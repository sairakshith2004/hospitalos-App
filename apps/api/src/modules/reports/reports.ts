import {
  operationsReportSchema,
  reportQuerySchema,
  type OperationsReport,
} from '@hospitalos/contracts';
import { sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';

import { bigintNumber, dateText, many, one, type Db } from '../../db/sql';
import { AppError } from '../../lib/errors';
import { requireAnyPermission } from '../../middleware/authenticate';
import { TODAY } from '../shared/access';

const local = (col: string) => sql.raw(`(${col} at time zone 'Asia/Kolkata')::date`);

/** Operational report for hospital dates [from, to]: every figure is a live query. */
export async function operationsReport(
  db: Db,
  from: string,
  to: string,
): Promise<OperationsReport> {
  const between = (col: string) => sql`${local(col)} between ${from}::date and ${to}::date`;
  const registrations = await one(
    db,
    sql`select count(*)::int as n from patients where ${between('created_at')}`,
    z.object({ n: z.number() }),
  );
  const appointments = await many(
    db,
    sql`select status, count(*)::int as count from appointments where visit_date between ${from}::date and ${to}::date and status <> 'rescheduled' group by status order by count desc`,
    z.object({ status: z.string(), count: z.number() }),
  );
  const visitsByDepartment = await many(
    db,
    sql`select d.name as department, count(*)::int as visits from appointments a join departments d on d.id = a.department_id
         where a.visit_date between ${from}::date and ${to}::date and a.checked_in_at is not null group by d.name order by visits desc`,
    z.object({ department: z.string(), visits: z.number() }),
  );
  const consultationsByDoctor = await many(
    db,
    sql`select e.full_name as doctor, count(*)::int as completed from encounters en join doctor_profiles dp on dp.id = en.doctor_id join employees e on e.id = dp.employee_id
         where en.status = 'completed' and ${between('en.completed_at')} group by e.full_name order by completed desc limit 30`,
    z.object({ doctor: z.string(), completed: z.number() }),
  );
  const labOrdersByTest = await many(
    db,
    sql`select t.name as test, count(*)::int as ordered, count(*) filter (where o.status = 'verified')::int as verified
          from lab_orders o join lab_tests t on t.id = o.test_id where ${between('o.created_at')} group by t.name order by ordered desc`,
    z.object({ test: z.string(), ordered: z.number(), verified: z.number() }),
  );
  const dispensing = await one(
    db,
    sql`select count(distinct d.id)::int as count, coalesce(sum(l.qty), 0)::int as units, coalesce(sum(l.qty * l.unit_price_paise), 0) as value
          from dispensings d join dispensing_lines l on l.dispensing_id = d.id where ${between('d.dispensed_at')}`,
    z.object({ count: z.number(), units: z.number(), value: bigintNumber }),
  );
  const inventory = await one(
    db,
    sql`select (select count(*)::int from stock_items where active) as items,
               (select count(*)::int from stock_items si where si.active and coalesce((select sum(b.qty_on_hand) from stock_batches b where b.stock_item_id = si.id and b.status = 'active' and (b.expiry_date is null or b.expiry_date >= ${TODAY})), 0) <= si.reorder_level) as low,
               (select coalesce(sum(qty_on_hand * unit_cost_paise), 0) from stock_batches where status = 'active' and (expiry_date is null or expiry_date >= ${TODAY})) as value,
               (select count(*)::int from stock_batches b, hospital_settings s where s.id = 1 and b.status = 'active' and b.qty_on_hand > 0 and b.expiry_date between ${TODAY} and ${TODAY} + s.near_expiry_days) as expiring`,
    z.object({ items: z.number(), low: z.number(), value: bigintNumber, expiring: z.number() }),
  );
  const staffActivity = await many(
    db,
    sql`select e.full_name as name, count(*)::int as events from audit_logs a join users u on u.id = a.actor_user_id join employees e on e.id = u.employee_id
         where ${between('a.occurred_at')} group by e.full_name order by events desc limit 20`,
    z.object({ name: z.string(), events: z.number() }),
  );
  const daily = await many(
    db,
    sql`select d::date::text as date,
               (select count(*)::int from patients where ${local('created_at')} = d::date) as registrations,
               (select count(*)::int from appointments where visit_date = d::date and checked_in_at is not null) as visits,
               coalesce((select sum(amount_paise) from payments where ${local('received_at')} = d::date), 0) as collected
          from generate_series(${from}::date, ${to}::date, interval '1 day') d order by d`,
    z.object({
      date: dateText,
      registrations: z.number(),
      visits: z.number(),
      collected: bigintNumber,
    }),
  );
  const wait = await one(
    db,
    sql`select avg(extract(epoch from (consult_started_at - checked_in_at)) / 60)::float8 as minutes from appointments
         where visit_date between ${from}::date and ${to}::date and checked_in_at is not null and consult_started_at is not null and consult_started_at >= checked_in_at`,
    z.object({ minutes: z.number().nullable() }),
  );
  return {
    from,
    to,
    registrations: registrations.n,
    appointments,
    visitsByDepartment,
    consultationsByDoctor,
    labOrdersByTest,
    dispensing: { count: dispensing.count, units: dispensing.units, valuePaise: dispensing.value },
    inventory: {
      items: inventory.items,
      lowStock: inventory.low,
      stockValuePaise: inventory.value,
      expiringBatches: inventory.expiring,
    },
    staffActivity,
    daily: daily.map((d) => ({
      date: d.date,
      registrations: d.registrations,
      visits: d.visits,
      collectedPaise: d.collected,
    })),
    averageWaitMinutes: wait.minutes === null ? null : Math.round(wait.minutes * 10) / 10,
  };
}

export function reportsRouter(db: Db): Router {
  const router = Router();
  router.get(
    '/reports/operations',
    requireAnyPermission(['report:operational', 'operations:oversee']),
    async (req, res) => {
      const { from, to } = reportQuerySchema.parse(req.query);
      const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
      if (days < 0 || days > 366)
        throw new AppError(
          400,
          'VALIDATION_FAILED',
          'Choose a range of up to one year, "from" before "to".',
        );
      res
        .set('Cache-Control', 'no-store')
        .json(operationsReportSchema.parse(await operationsReport(db, from, to)));
    },
  );
  return router;
}
