import type { Dashboard } from '@hospitalos/contracts';
import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { dateText, one, type Db } from '../../db/sql';
import type { AuthContext } from '../../http/context';
import { doctorIdOf, TODAY } from '../shared/access';

/**
 * Role dashboards (phase 1.11, DB-1): every figure is a database query run by the server; nothing
 * is invented, cached on the phone or estimated. Roles whose modules arrive later get no figures.
 */
type Metric = Dashboard['metrics'][number];
const count = z.object({ n: z.union([z.string(), z.number()]).transform(Number) });

export function createDashboardService(db: Db) {
  const value = async (query: SQL) => (await one(db, query, count)).n;
  const metric = (
    key: string,
    label: string,
    v: number,
    unit: 'count' | 'paise' = 'count',
    hint: string | null = null,
  ): Metric => ({ key, label, value: v, unit, hint });

  return {
    async forUser(actor: AuthContext): Promise<Dashboard> {
      const date = (await one(db, sql`select ${TODAY}::text as d`, z.object({ d: dateText }))).d;
      const roles = actor.roles;
      const metrics: Metric[] = [];
      const tasks: Dashboard['tasks'] = [];
      const has = (role: string) => roles.some((r) => r === role);

      if (has('REC') || has('ADM') || has('SA')) {
        metrics.push(
          metric(
            'appointments_today',
            "Today's appointments",
            await value(
              sql`select count(*) as n from appointments where visit_date = ${TODAY} and status <> 'rescheduled'`,
            ),
          ),
          metric(
            'arrived_today',
            'Arrived',
            await value(
              sql`select count(*) as n from appointments where visit_date = ${TODAY} and checked_in_at is not null`,
            ),
          ),
          metric(
            'waiting_now',
            'Waiting now',
            await value(
              sql`select count(*) as n from appointments where visit_date = ${TODAY} and status = 'checked_in'`,
            ),
          ),
          metric(
            'new_patients_today',
            'New registrations',
            await value(
              sql`select count(*) as n from patients where (created_at at time zone 'Asia/Kolkata')::date = ${TODAY}`,
            ),
          ),
        );
        tasks.push({
          key: 'follow_ups_due',
          title: 'Follow-ups due or overdue',
          count: await value(
            sql`select count(*) as n from follow_ups where status = 'pending' and due_from <= ${TODAY}`,
          ),
        });
      }
      if (has('DOC')) {
        const doctorId = (await doctorIdOf(db, actor.userId)) ?? null;
        metrics.push(
          metric(
            'my_appointments_today',
            'My appointments today',
            await value(
              sql`select count(*) as n from appointments where doctor_id = ${doctorId} and visit_date = ${TODAY} and status not in ('cancelled', 'rescheduled')`,
            ),
          ),
          metric(
            'my_queue',
            'In my queue',
            await value(
              sql`select count(*) as n from appointments where doctor_id = ${doctorId} and visit_date = ${TODAY} and status = 'checked_in'`,
            ),
          ),
          metric(
            'my_open_encounters',
            'Consultations in progress',
            await value(
              sql`select count(*) as n from encounters where doctor_id = ${doctorId} and status = 'in_progress'`,
            ),
          ),
        );
        tasks.push({
          key: 'my_follow_ups',
          title: 'My follow-ups waiting to be booked',
          count: await value(
            sql`select count(*) as n from follow_ups where target_doctor_id = ${doctorId} and status = 'pending'`,
          ),
        });
      }
      if (has('NUR')) {
        metrics.push(
          metric(
            'my_sessions_today',
            'My sessions today',
            await value(
              sql`select count(*) as n from nurse_assignments where nurse_user_id = ${actor.userId} and session_date = ${TODAY} and revoked_at is null`,
            ),
          ),
          metric(
            'my_patients_waiting',
            'Checked-in patients in my sessions',
            await value(
              sql`select count(*) as n from appointments a join nurse_assignments na on na.doctor_id = a.doctor_id and na.session_date = a.visit_date and na.nurse_user_id = ${actor.userId} and na.revoked_at is null where a.visit_date = ${TODAY} and a.status in ('checked_in', 'in_consultation') and (a.doctor_schedule_id is null or a.doctor_schedule_id = na.doctor_schedule_id)`,
            ),
          ),
        );
      }
      if (has('PHA') || has('INV')) {
        metrics.push(
          metric(
            'rx_waiting',
            'Prescriptions to dispense',
            await value(
              sql`select count(*) as n from prescriptions where status in ('issued', 'partially_dispensed') and valid_until >= ${TODAY}`,
            ),
          ),
          metric(
            'dispensed_today',
            'Dispensed today',
            await value(
              sql`select count(*) as n from dispensings where (dispensed_at at time zone 'Asia/Kolkata')::date = ${TODAY}`,
            ),
          ),
          metric(
            'low_stock_items',
            'Medicines at or below reorder level',
            await value(
              sql`select count(*) as n from stock_items si where si.kind = 'medicine' and si.active and coalesce((select sum(qty_on_hand) from stock_batches b where b.stock_item_id = si.id and b.status = 'active' and (b.expiry_date is null or b.expiry_date >= ${TODAY})), 0) <= si.reorder_level`,
            ),
          ),
          metric(
            'expiring_batches',
            'Batches expiring within the alert window',
            await value(
              sql`select count(*) as n from stock_batches b, hospital_settings s where s.id = 1 and b.status = 'active' and b.qty_on_hand > 0 and b.expiry_date between ${TODAY} and ${TODAY} + s.near_expiry_days`,
            ),
          ),
        );
      }
      if (has('LAB')) {
        metrics.push(
          metric(
            'samples_pending',
            'Samples to collect',
            await value(sql`select count(*) as n from lab_orders where status = 'ordered'`),
          ),
          metric(
            'tests_in_process',
            'Tests in process',
            await value(
              sql`select count(*) as n from lab_orders where status in ('sample_collected', 'in_process')`,
            ),
          ),
          metric(
            'awaiting_verification',
            'Results awaiting verification',
            await value(sql`select count(*) as n from lab_orders where status = 'resulted'`),
          ),
        );
      }
      if (has('FIN') || has('ADM') || has('SA')) {
        metrics.push(
          metric(
            'draft_invoices',
            'Draft invoices',
            await value(sql`select count(*) as n from invoices where status = 'draft'`),
          ),
          metric(
            'collected_today',
            'Collected today',
            await value(
              sql`select coalesce(sum(amount_paise), 0) as n from payments where (received_at at time zone 'Asia/Kolkata')::date = ${TODAY}`,
            ),
            'paise',
          ),
          metric(
            'outstanding',
            'Outstanding on issued invoices',
            await value(
              sql`select coalesce(sum(total_paise - paid_paise), 0) as n from invoices where status in ('issued', 'partially_paid')`,
            ),
            'paise',
          ),
        );
        tasks.push({
          key: 'open_corrections',
          title: 'Billing corrections waiting for Finance',
          count: await value(
            sql`select count(*) as n from billing_corrections where status = 'open'`,
          ),
        });
      }
      if (has('SA')) {
        metrics.push(
          metric(
            'active_staff',
            'Active staff accounts',
            await value(
              sql`select count(*) as n from users where status = 'active' and not is_demo`,
            ),
          ),
          metric(
            'audit_events_today',
            'Audit events today',
            await value(
              sql`select count(*) as n from audit_logs where (occurred_at at time zone 'Asia/Kolkata')::date = ${TODAY}`,
            ),
          ),
        );
      }
      if (has('HR') && !has('SA')) {
        metrics.push(
          metric(
            'active_staff',
            'Active staff accounts',
            await value(
              sql`select count(*) as n from users where status = 'active' and not is_demo`,
            ),
          ),
        );
      }
      if (has('INV') || has('ADM') || has('SA')) {
        metrics.push(
          metric(
            'po_awaiting_approval',
            'Purchase orders awaiting approval',
            await value(sql`select count(*) as n from purchase_orders where status = 'requested'`),
          ),
          metric(
            'po_to_receive',
            'Approved orders to receive',
            await value(
              sql`select count(*) as n from purchase_orders where status in ('approved', 'partially_received')`,
            ),
          ),
          metric(
            'equipment_maintenance_overdue',
            'Equipment maintenance overdue',
            await value(
              sql`select count(*) as n from equipment where status <> 'retired' and next_maintenance_due < ${TODAY}`,
            ),
          ),
        );
      }
      if (has('PHA') || has('INV')) {
        metrics.push(
          metric(
            'transfers_in_transit',
            'Stock transfers in transit',
            await value(sql`select count(*) as n from stock_transfers where status = 'in_transit'`),
          ),
        );
      }
      if (has('HR') || has('ADM') || has('SA')) {
        metrics.push(
          metric(
            'leave_pending',
            'Leave requests pending',
            await value(sql`select count(*) as n from leave_requests where status = 'pending'`),
          ),
          metric(
            'attendance_missing_today',
            'Staff without attendance today',
            await value(
              sql`select count(*) as n from employees e where e.employment_status = 'active' and not exists (select 1 from attendance_records a where a.employee_id = e.id and a.work_date = ${TODAY})`,
            ),
          ),
        );
      }
      if (has('MKT') || has('ADM') || has('SA')) {
        metrics.push(
          metric(
            'enquiries_new',
            'New enquiries',
            await value(sql`select count(*) as n from enquiries where status = 'new'`),
          ),
          metric(
            'campaigns_active',
            'Active campaigns',
            await value(sql`select count(*) as n from campaigns where status = 'active'`),
          ),
          metric(
            'enquiries_converted_month',
            'Enquiries converted this month',
            await value(
              sql`select count(*) as n from enquiries where status = 'converted' and date_trunc('month', (updated_at at time zone 'Asia/Kolkata')) = date_trunc('month', ${TODAY}::timestamp)`,
            ),
          ),
        );
      }
      if (has('FIN') || has('ADM') || has('SA')) {
        tasks.push(
          {
            key: 'discounts_pending',
            title: 'Discounts waiting for approval',
            count: await value(
              sql`select count(*) as n from invoice_discounts where status = 'pending'`,
            ),
          },
          {
            key: 'refunds_pending',
            title: 'Refunds waiting for approval',
            count: await value(sql`select count(*) as n from refunds where status = 'requested'`),
          },
          {
            key: 'expenses_pending',
            title: 'Expenses waiting for approval',
            count: await value(sql`select count(*) as n from expenses where status = 'submitted'`),
          },
        );
      }
      tasks.push(
        {
          key: 'my_open_tasks',
          title: 'My open tasks',
          count: await value(
            sql`select count(*) as n from tasks where assigned_to = ${actor.userId} and status in ('open', 'in_progress')`,
          ),
        },
        {
          key: 'unread_messages',
          title: 'Unread messages',
          count: await value(
            sql`select count(*) as n from message_recipients where recipient_id = ${actor.userId} and read_at is null`,
          ),
        },
      );
      // Keep one entry per key (a user with several roles would otherwise see duplicates).
      const unique = metrics.filter(
        (m, index) => metrics.findIndex((x) => x.key === m.key) === index,
      );
      return { date, role: roles.join(',') || 'none', metrics: unique, tasks };
    },
  };
}

export type DashboardService = ReturnType<typeof createDashboardService>;
