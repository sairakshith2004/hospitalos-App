import type { RoleCode } from '@hospitalos/contracts';
import { sql } from 'drizzle-orm';
import { z } from 'zod';

import { userActor, writeAudit } from '../../audit';
import type { AuthContext, RequestMeta } from '../../http/context';
import {
  bigintNumber,
  dateText,
  many,
  maybeOne,
  one,
  run,
  timestamptz,
  transaction,
  type Db,
} from '../../db/sql';
import { notFound, TODAY } from '../shared/access';
import {
  assertDifferentPerson,
  forbidden,
  invalidState,
  notify,
  notifyHolders,
  staffName,
  unprocessable,
} from '../shared/ops';

const employeeRow = z.object({
  id: z.uuid(),
  employee_no: z.string(),
  full_name: z.string(),
  department_code: z.string(),
  department_name: z.string(),
  designation: z.string(),
  email: z.string().nullable(),
  employment_status: z.enum(['active', 'on_leave', 'exited']),
  phone: z.string().nullable(),
  date_of_joining: dateText.nullable(),
  employment_type: z.string().nullable(),
  emergency_contact: z.string().nullable(),
  address: z.string().nullable(),
  monthly_salary_paise: bigintNumber.nullable(),
  user_id: z.uuid().nullable(),
  roles: z.array(z.string()),
});
const EMPLOYEE_SELECT = sql`select e.id, e.employee_no, e.full_name, d.code as department_code, d.name as department_name, e.designation, e.email::text as email,
    e.employment_status, p.phone, p.date_of_joining::text as date_of_joining, p.employment_type, p.emergency_contact, p.address, p.monthly_salary_paise,
    u.id as user_id,
    coalesce((select array_agg(r.code order by r.code) from user_roles ur join roles r on r.id = ur.role_id where ur.user_id = u.id), '{}') as roles
  from employees e join departments d on d.id = e.department_id
  left join employee_profiles p on p.employee_id = e.id left join users u on u.employee_id = e.id`;

function toEmployee(r: z.infer<typeof employeeRow>, seePay: boolean) {
  return {
    id: r.id,
    employeeNo: r.employee_no,
    fullName: r.full_name,
    departmentCode: r.department_code,
    departmentName: r.department_name,
    designation: r.designation,
    email: r.email,
    employmentStatus: r.employment_status,
    phone: r.phone,
    dateOfJoining: r.date_of_joining,
    employmentType: r.employment_type,
    emergencyContact: r.emergency_contact,
    address: r.address,
    ...(seePay ? { monthlySalaryPaise: r.monthly_salary_paise } : {}),
    userId: r.user_id,
    roles: r.roles.filter((x): x is RoleCode => /^[A-Z]{2,3}$/.test(x)),
  };
}

const leaveRow = z.object({
  id: z.uuid(),
  employee_id: z.uuid(),
  employee_name: z.string(),
  department_code: z.string(),
  leave_type: z.enum(['casual', 'sick', 'earned', 'unpaid', 'maternity', 'other']),
  start_date: dateText,
  end_date: dateText,
  days: z.number(),
  reason: z.string(),
  status: z.enum(['pending', 'approved', 'rejected', 'cancelled']),
  requested_at: timestamptz,
  decided_by: z.string().nullable(),
  decision_note: z.string().nullable(),
  requested_by: z.uuid(),
});
const LEAVE_SELECT = sql`select l.id, l.employee_id, e.full_name as employee_name, d.code as department_code, l.leave_type, l.start_date::text as start_date,
    l.end_date::text as end_date, (l.end_date - l.start_date + 1)::int as days, l.reason, l.status, l.requested_at,
    ${staffName(sql`l.decided_by`)} as decided_by, l.decision_note, l.requested_by
  from leave_requests l join employees e on e.id = l.employee_id join departments d on d.id = e.department_id`;
const toLeave = (r: z.infer<typeof leaveRow>, me: string) => ({
  id: r.id,
  employeeId: r.employee_id,
  employeeName: r.employee_name,
  departmentCode: r.department_code,
  leaveType: r.leave_type,
  startDate: r.start_date,
  endDate: r.end_date,
  days: r.days,
  reason: r.reason,
  status: r.status,
  requestedAt: r.requested_at,
  decidedBy: r.decided_by,
  decisionNote: r.decision_note,
  mine: r.requested_by === me,
});

const payrollRow = z.object({
  id: z.uuid(),
  employee_id: z.uuid(),
  employee_name: z.string(),
  employee_no: z.string(),
  period_month: z.string(),
  gross_paise: bigintNumber,
  deductions_paise: bigintNumber,
  net_paise: bigintNumber,
  status: z.enum(['draft', 'finalized']),
  note: z.string().nullable(),
});

/** Human resources (W5). Salary data is returned only to holders of payroll:manage. */
export function createHrService(db: Db) {
  const employeeById = async (id: string, seePay: boolean) => {
    const r = await maybeOne(db, sql`${EMPLOYEE_SELECT} where e.id = ${id}`, employeeRow);
    if (!r) throw notFound();
    return toEmployee(r, seePay);
  };
  return {
    async employees(actor: AuthContext) {
      const seePay = actor.permissions.has('payroll:manage');
      const rows = await many(
        db,
        sql`${EMPLOYEE_SELECT} order by e.employment_status = 'exited', e.full_name`,
        employeeRow,
      );
      return rows.map((r) => toEmployee(r, seePay));
    },
    employee: (actor: AuthContext, id: string) =>
      employeeById(id, actor.permissions.has('payroll:manage')),

    async updateEmployee(
      actor: AuthContext,
      id: string,
      input: {
        departmentCode?: string | undefined;
        designation?: string | undefined;
        employmentStatus?: 'active' | 'on_leave' | 'exited' | undefined;
        phone?: string | undefined;
        dateOfJoining?: string | undefined;
        employmentType?: string | undefined;
        emergencyContact?: string | undefined;
        address?: string | undefined;
        monthlySalaryPaise?: number | undefined;
        reason: string;
      },
      meta: RequestMeta,
    ) {
      if (input.monthlySalaryPaise !== undefined && !actor.permissions.has('payroll:manage'))
        throw forbidden('Only payroll managers may change salary details.');
      const touchesEmployment =
        input.departmentCode !== undefined ||
        input.designation !== undefined ||
        input.employmentStatus !== undefined;
      if (touchesEmployment && !actor.permissions.has('employee:manage')) throw forbidden();
      await transaction(db, async (tx) => {
        const e = await maybeOne(
          tx,
          sql`select id from employees where id = ${id} for update`,
          z.object({ id: z.uuid() }),
        );
        if (!e) throw notFound();
        let departmentId: string | null = null;
        if (input.departmentCode !== undefined) {
          const d = await maybeOne(
            tx,
            sql`select id from departments where code = ${input.departmentCode} and active`,
            z.object({ id: z.uuid() }),
          );
          if (!d) throw unprocessable('Unknown department.');
          departmentId = d.id;
        }
        await run(
          tx,
          sql`update employees set department_id = coalesce(${departmentId}::uuid, department_id), designation = coalesce(${input.designation ?? null}, designation),
                     employment_status = coalesce(${input.employmentStatus ?? null}, employment_status), updated_by = ${actor.userId} where id = ${id}`,
        );
        await run(
          tx,
          sql`insert into employee_profiles (employee_id, phone, date_of_joining, employment_type, emergency_contact, address, monthly_salary_paise, updated_by)
              values (${id}, ${input.phone ?? null}, ${input.dateOfJoining ?? null}, ${input.employmentType ?? null}, ${input.emergencyContact ?? null},
                      ${input.address ?? null}, ${input.monthlySalaryPaise ?? null}, ${actor.userId})
              on conflict (employee_id) do update set
                phone = coalesce(excluded.phone, employee_profiles.phone),
                date_of_joining = coalesce(excluded.date_of_joining, employee_profiles.date_of_joining),
                employment_type = coalesce(excluded.employment_type, employee_profiles.employment_type),
                emergency_contact = coalesce(excluded.emergency_contact, employee_profiles.emergency_contact),
                address = coalesce(excluded.address, employee_profiles.address),
                monthly_salary_paise = coalesce(excluded.monthly_salary_paise, employee_profiles.monthly_salary_paise),
                updated_by = excluded.updated_by`,
        );
        // Salary values are never written to the audit trail, only the fact that they changed.
        const { reason, monthlySalaryPaise, ...rest } = input;
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'employee.updated',
          entityType: 'employee',
          entityId: id,
          changes: {
            ...rest,
            ...(monthlySalaryPaise !== undefined ? { salaryChanged: true } : {}),
          },
          reason,
        });
      });
      return employeeById(id, actor.permissions.has('payroll:manage'));
    },

    async attendance(date: string) {
      const rows = await many(
        db,
        sql`select coalesce(a.id, gen_random_uuid()) as id, e.id as employee_id, e.full_name as employee_name, d.code as department_code, ${date}::text as work_date,
                   coalesce(a.status, 'absent') as status, to_char(a.check_in, 'HH24:MI') as check_in, to_char(a.check_out, 'HH24:MI') as check_out, a.note,
                   a.id is not null as recorded
              from employees e join departments d on d.id = e.department_id
              left join attendance_records a on a.employee_id = e.id and a.work_date = ${date}::date
             where e.employment_status <> 'exited' order by d.code, e.full_name`,
        z.object({
          id: z.uuid(),
          employee_id: z.uuid(),
          employee_name: z.string(),
          department_code: z.string(),
          work_date: dateText,
          status: z.enum(['present', 'absent', 'half_day', 'on_leave', 'holiday']),
          check_in: z.string().nullable(),
          check_out: z.string().nullable(),
          note: z.string().nullable(),
          recorded: z.boolean(),
        }),
      );
      return rows.map((r) => ({
        id: r.id,
        employeeId: r.employee_id,
        employeeName: r.employee_name,
        departmentCode: r.department_code,
        workDate: r.work_date,
        status: r.status,
        checkIn: r.check_in,
        checkOut: r.check_out,
        note: r.recorded ? r.note : 'Not recorded yet',
      }));
    },

    async recordAttendance(
      actor: AuthContext,
      input: {
        employeeId: string;
        workDate: string;
        status: string;
        checkIn?: string | undefined;
        checkOut?: string | undefined;
        note?: string | undefined;
      },
      meta: RequestMeta,
    ) {
      await transaction(db, async (tx) => {
        const future = await one(
          tx,
          sql`select ${input.workDate}::date > ${TODAY} as f`,
          z.object({ f: z.boolean() }),
        );
        if (future.f) throw unprocessable('Attendance cannot be recorded for a future date.');
        await run(
          tx,
          sql`insert into attendance_records (employee_id, work_date, status, check_in, check_out, note, recorded_by)
              values (${input.employeeId}, ${input.workDate}, ${input.status}, ${input.checkIn ?? null}::time, ${input.checkOut ?? null}::time, ${input.note ?? null}, ${actor.userId})
              on conflict (employee_id, work_date) do update set status = excluded.status, check_in = excluded.check_in, check_out = excluded.check_out,
                note = excluded.note, recorded_by = excluded.recorded_by`,
        );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'attendance.recorded',
          entityType: 'employee',
          entityId: input.employeeId,
          changes: { workDate: input.workDate, status: input.status },
        });
      });
    },

    async leave(actor: AuthContext, status?: string) {
      const all = actor.permissions.has('leave:approve');
      const rows = await many(
        db,
        sql`${LEAVE_SELECT} where (${all} or l.requested_by = ${actor.userId}) and (${status ?? null}::text is null or l.status = ${status ?? null})
             order by l.status = 'pending' desc, l.start_date desc limit 300`,
        leaveRow,
      );
      return rows.map((r) => toLeave(r, actor.userId));
    },

    async requestLeave(
      actor: AuthContext,
      input: { leaveType: string; startDate: string; endDate: string; reason: string },
      meta: RequestMeta,
    ) {
      const id = await transaction(db, async (tx) => {
        const me = await one(
          tx,
          sql`select employee_id from users where id = ${actor.userId}`,
          z.object({ employee_id: z.uuid() }),
        );
        const overlap = await maybeOne(
          tx,
          sql`select id from leave_requests where employee_id = ${me.employee_id} and status in ('pending', 'approved')
                and daterange(start_date, end_date, '[]') && daterange(${input.startDate}::date, ${input.endDate}::date, '[]')`,
          z.object({ id: z.uuid() }),
        );
        if (overlap)
          throw invalidState(
            'You already have leave requested or approved for some of these days.',
          );
        const row = await one(
          tx,
          sql`insert into leave_requests (employee_id, requested_by, leave_type, start_date, end_date, reason)
              values (${me.employee_id}, ${actor.userId}, ${input.leaveType}, ${input.startDate}, ${input.endDate}, ${input.reason}) returning id`,
          z.object({ id: z.uuid() }),
        );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'leave.requested',
          entityType: 'leave_request',
          entityId: row.id,
          changes: {
            leaveType: input.leaveType,
            startDate: input.startDate,
            endDate: input.endDate,
          },
        });
        await notifyHolders(
          tx,
          'leave:approve',
          'leave.requested',
          'A leave request is waiting for a decision',
          '/hr/leave',
          actor.userId,
        );
        return row.id;
      });
      return toLeave(
        await one(db, sql`${LEAVE_SELECT} where l.id = ${id}`, leaveRow),
        actor.userId,
      );
    },

    async decideLeave(
      actor: AuthContext,
      id: string,
      decision: 'approve' | 'reject',
      note: string | undefined,
      meta: RequestMeta,
    ) {
      await transaction(db, async (tx) => {
        const l = await maybeOne(
          tx,
          sql`select status, requested_by, employee_id from leave_requests where id = ${id} for update`,
          z.object({ status: z.string(), requested_by: z.uuid(), employee_id: z.uuid() }),
        );
        if (!l) throw notFound();
        if (l.status !== 'pending')
          throw invalidState('This leave request has already been decided.');
        assertDifferentPerson(l.requested_by, actor.userId, 'leave');
        await run(
          tx,
          sql`update leave_requests set status = ${decision === 'approve' ? 'approved' : 'rejected'}, decided_by = ${actor.userId}, decided_at = now(),
                     decision_note = ${note ?? null} where id = ${id}`,
        );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: decision === 'approve' ? 'leave.approved' : 'leave.rejected',
          entityType: 'leave_request',
          entityId: id,
          reason: note ?? null,
        });
        await notify(
          tx,
          l.requested_by,
          'leave.decided',
          `Your leave request was ${decision === 'approve' ? 'approved' : 'rejected'}`,
          '/hr/leave',
        );
      });
      const r = await one(db, sql`${LEAVE_SELECT} where l.id = ${id}`, leaveRow);
      return toLeave(r, actor.userId);
    },

    async cancelLeave(actor: AuthContext, id: string, meta: RequestMeta) {
      await transaction(db, async (tx) => {
        const l = await maybeOne(
          tx,
          sql`select status, requested_by from leave_requests where id = ${id} for update`,
          z.object({ status: z.string(), requested_by: z.uuid() }),
        );
        if (!l || l.requested_by !== actor.userId) throw notFound();
        if (l.status !== 'pending') throw invalidState('Only a pending request can be withdrawn.');
        await run(tx, sql`update leave_requests set status = 'cancelled' where id = ${id}`);
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'leave.withdrawn',
          entityType: 'leave_request',
          entityId: id,
        });
      });
    },

    async payroll(month: string) {
      const rows = await many(
        db,
        sql`select p.id, p.employee_id, e.full_name as employee_name, e.employee_no, to_char(p.period_month, 'YYYY-MM') as period_month,
                   p.gross_paise, p.deductions_paise, p.net_paise, p.status, p.note
              from payroll_records p join employees e on e.id = p.employee_id
             where p.period_month = to_date(${month}, 'YYYY-MM') order by e.full_name`,
        payrollRow,
      );
      const items = rows.map((r) => ({
        id: r.id,
        employeeId: r.employee_id,
        employeeName: r.employee_name,
        employeeNo: r.employee_no,
        periodMonth: r.period_month,
        grossPaise: r.gross_paise,
        deductionsPaise: r.deductions_paise,
        netPaise: r.net_paise,
        status: r.status,
        note: r.note,
      }));
      return {
        items,
        totals: {
          grossPaise: items.reduce((s, i) => s + i.grossPaise, 0),
          deductionsPaise: items.reduce((s, i) => s + i.deductionsPaise, 0),
          netPaise: items.reduce((s, i) => s + i.netPaise, 0),
        },
      };
    },

    async savePayroll(
      actor: AuthContext,
      input: {
        employeeId: string;
        periodMonth: string;
        grossPaise: number;
        deductionsPaise: number;
        note?: string | undefined;
      },
      meta: RequestMeta,
    ) {
      if (input.deductionsPaise > input.grossPaise)
        throw unprocessable('Deductions cannot exceed the gross amount.');
      await transaction(db, async (tx) => {
        const existing = await maybeOne(
          tx,
          sql`select status from payroll_records where employee_id = ${input.employeeId} and period_month = to_date(${input.periodMonth}, 'YYYY-MM') for update`,
          z.object({ status: z.string() }),
        );
        if (existing?.status === 'finalized')
          throw invalidState('This payroll record is finalized and cannot change.');
        await run(
          tx,
          sql`insert into payroll_records (employee_id, period_month, gross_paise, deductions_paise, net_paise, note, prepared_by)
              values (${input.employeeId}, to_date(${input.periodMonth}, 'YYYY-MM'), ${input.grossPaise}, ${input.deductionsPaise},
                      ${input.grossPaise - input.deductionsPaise}, ${input.note ?? null}, ${actor.userId})
              on conflict (employee_id, period_month) do update set gross_paise = excluded.gross_paise, deductions_paise = excluded.deductions_paise,
                net_paise = excluded.net_paise, note = excluded.note, prepared_by = excluded.prepared_by, prepared_at = now()`,
        );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'payroll.saved',
          entityType: 'employee',
          entityId: input.employeeId,
          changes: { periodMonth: input.periodMonth },
        });
      });
      return this.payroll(input.periodMonth);
    },

    async finalizePayroll(actor: AuthContext, month: string, meta: RequestMeta) {
      return transaction(db, async (tx) => {
        const n = await run(
          tx,
          sql`update payroll_records set status = 'finalized', finalized_by = ${actor.userId}, finalized_at = now()
               where period_month = to_date(${month}, 'YYYY-MM') and status = 'draft'`,
        );
        if (n === 0) throw invalidState('There are no draft payroll records for this month.');
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'payroll.finalized',
          entityType: 'payroll',
          entityId: month,
          changes: { records: n },
        });
        return { finalized: n };
      });
    },

    async summary() {
      const date = (await one(db, sql`select ${TODAY}::text as d`, z.object({ d: dateText }))).d;
      const headcount = await many(
        db,
        sql`select d.name as department_name, count(*) filter (where e.employment_status = 'active')::int as active,
                   count(*) filter (where e.employment_status = 'on_leave')::int as on_leave
              from employees e join departments d on d.id = e.department_id where e.employment_status <> 'exited' group by d.name order by d.name`,
        z.object({ department_name: z.string(), active: z.number(), on_leave: z.number() }),
      );
      const attendance = await many(
        db,
        sql`select status, count(*)::int as count from attendance_records where work_date = ${TODAY} group by status order by status`,
        z.object({ status: z.string(), count: z.number() }),
      );
      const pending = await one(
        db,
        sql`select count(*)::int as n from leave_requests where status = 'pending'`,
        z.object({ n: z.number() }),
      );
      const missing = await one(
        db,
        sql`select count(*)::int as n from employees e where e.employment_status = 'active'
              and not exists (select 1 from attendance_records a where a.employee_id = e.id and a.work_date = ${TODAY})`,
        z.object({ n: z.number() }),
      );
      return {
        date,
        headcount: headcount.map((h) => ({
          departmentName: h.department_name,
          active: h.active,
          onLeave: h.on_leave,
        })),
        attendanceToday: attendance,
        pendingLeave: pending.n,
        employeesWithoutAttendanceToday: missing.n,
      };
    },
  };
}

export type HrService = ReturnType<typeof createHrService>;
