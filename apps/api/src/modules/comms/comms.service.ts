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
  nullableTimestamptz,
  one,
  run,
  timestamptz,
  transaction,
  type Db,
} from '../../db/sql';
import { notFound, TODAY } from '../shared/access';
import { forbidden, notify, staffName, unprocessable } from '../shared/ops';

const messageRow = z.object({
  id: z.uuid(),
  kind: z.enum(['message', 'call_request']),
  subject: z.string(),
  body: z.string(),
  sender_id: z.uuid(),
  sender_name: z.string(),
  recipients: z.array(z.object({ id: z.uuid(), name: z.string(), readAt: z.string().nullable() })),
  patient_id: z.uuid().nullable(),
  patient_mrn: z.string().nullable(),
  patient_name: z.string().nullable(),
  sent_at: timestamptz,
  read_at: nullableTimestamptz,
});
const messageSelect = (
  me: string,
) => sql`select m.id, m.kind, m.subject, m.body, m.sender_id, ${staffName(sql`m.sender_id`)} as sender_name,
    (select json_agg(json_build_object('id', r.recipient_id, 'name', ${staffName(sql`r.recipient_id`)},
              'readAt', to_char(r.read_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) order by r.recipient_id)
       from message_recipients r where r.message_id = m.id) as recipients,
    p.id as patient_id, p.mrn as patient_mrn, p.first_name || ' ' || p.last_name as patient_name, m.sent_at,
    (select r.read_at from message_recipients r where r.message_id = m.id and r.recipient_id = ${me}) as read_at
  from messages m left join patients p on p.id = m.patient_id`;
const toMessage = (r: z.infer<typeof messageRow>) => ({
  id: r.id,
  kind: r.kind,
  subject: r.subject,
  body: r.body,
  sender: { id: r.sender_id, name: r.sender_name },
  recipients: r.recipients,
  patient:
    r.patient_id && r.patient_mrn && r.patient_name
      ? { id: r.patient_id, mrn: r.patient_mrn, name: r.patient_name }
      : null,
  sentAt: r.sent_at,
  readAt: r.read_at,
});

const taskRow = z.object({
  id: z.uuid(),
  title: z.string(),
  details: z.string().nullable(),
  assigned_to: z.uuid(),
  assigned_name: z.string(),
  created_by: z.uuid(),
  created_name: z.string(),
  due_date: dateText.nullable(),
  status: z.enum(['open', 'in_progress', 'done', 'cancelled']),
  created_at: timestamptz,
  overdue: z.boolean(),
});
const TASK_SELECT = sql`select t.id, t.title, t.details, t.assigned_to, ${staffName(sql`t.assigned_to`)} as assigned_name, t.created_by, ${staffName(sql`t.created_by`)} as created_name,
    t.due_date::text as due_date, t.status, t.created_at, coalesce(t.status in ('open', 'in_progress') and t.due_date < ${TODAY}, false) as overdue
  from tasks t`;
const toTask = (r: z.infer<typeof taskRow>) => ({
  id: r.id,
  title: r.title,
  details: r.details,
  assignedTo: { id: r.assigned_to, name: r.assigned_name },
  createdBy: { id: r.created_by, name: r.created_name },
  dueDate: r.due_date,
  status: r.status,
  createdAt: r.created_at,
  overdue: r.overdue,
});

/**
 * Internal communication (W5): staff messages and call requests, per-user notifications, notices
 * for everyone, and assigned tasks. Nothing leaves the hospital: no email, SMS or video.
 */
export function createCommsService(db: Db) {
  return {
    async directory() {
      const rows = await many(
        db,
        sql`select u.id, e.full_name, d.code as department_code,
                   coalesce((select array_agg(r.code order by r.code) from user_roles ur join roles r on r.id = ur.role_id where ur.user_id = u.id), '{}') as roles
              from users u join employees e on e.id = u.employee_id join departments d on d.id = e.department_id
             where u.status = 'active' order by e.full_name`,
        z.object({
          id: z.uuid(),
          full_name: z.string(),
          department_code: z.string(),
          roles: z.array(z.string()),
        }),
      );
      return rows.map((r) => ({
        id: r.id,
        fullName: r.full_name,
        departmentCode: r.department_code,
        roles: r.roles.filter((x): x is RoleCode => /^[A-Z]{2,3}$/.test(x)),
      }));
    },

    async messages(actor: AuthContext, box: 'inbox' | 'sent') {
      const rows = await many(
        db,
        box === 'inbox'
          ? sql`${messageSelect(actor.userId)} where exists (select 1 from message_recipients r where r.message_id = m.id and r.recipient_id = ${actor.userId})
                 order by m.sent_at desc limit 200`
          : sql`${messageSelect(actor.userId)} where m.sender_id = ${actor.userId} order by m.sent_at desc limit 200`,
        messageRow,
      );
      return rows.map(toMessage);
    },

    async open(actor: AuthContext, id: string) {
      const r = await maybeOne(
        db,
        sql`${messageSelect(actor.userId)} where m.id = ${id}`,
        messageRow,
      );
      if (!r || (r.sender_id !== actor.userId && !r.recipients.some((x) => x.id === actor.userId)))
        throw notFound();
      await run(
        db,
        sql`update message_recipients set read_at = now() where message_id = ${id} and recipient_id = ${actor.userId} and read_at is null`,
      );
      return toMessage(
        (await maybeOne(db, sql`${messageSelect(actor.userId)} where m.id = ${id}`, messageRow)) ??
          r,
      );
    },

    async send(
      actor: AuthContext,
      input: {
        recipientIds: readonly string[];
        kind: 'message' | 'call_request';
        subject: string;
        body: string;
        patientId?: string | undefined;
      },
      meta: RequestMeta,
    ) {
      if (input.kind === 'call_request' && !actor.permissions.has('call_request:create'))
        throw forbidden('You may not send call requests.');
      if (input.patientId && !actor.permissions.has('patient:read_demographics'))
        throw forbidden('You may not refer to patients.');
      const recipients = [...new Set(input.recipientIds)].filter((id) => id !== actor.userId);
      if (recipients.length === 0) throw unprocessable('Choose at least one other person.');
      const id = await transaction(db, async (tx) => {
        const active = await many(
          tx,
          sql`select id from users where status = 'active' and id in ${recipients}`,
          z.object({ id: z.uuid() }),
        );
        if (active.length !== recipients.length)
          throw unprocessable('Some recipients are not active staff members.');
        const row = await one(
          tx,
          sql`insert into messages (sender_id, kind, subject, body, patient_id) values (${actor.userId}, ${input.kind}, ${input.subject}, ${input.body}, ${input.patientId ?? null}) returning id`,
          z.object({ id: z.uuid() }),
        );
        for (const r of recipients) {
          await run(
            tx,
            sql`insert into message_recipients (message_id, recipient_id) values (${row.id}, ${r})`,
          );
          if (input.kind === 'call_request')
            await notify(
              tx,
              r,
              'call_request',
              `Call request: ${input.subject}`,
              `/inbox/messages/${row.id}`,
            );
        }
        // Content is not copied into the audit trail (it may mention patients); only the fact.
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: input.kind === 'call_request' ? 'message.call_requested' : 'message.sent',
          entityType: 'message',
          entityId: row.id,
          patientId: input.patientId ?? null,
          changes: { recipients: recipients.length },
        });
        return row.id;
      });
      return this.open(actor, id);
    },

    async notifications(actor: AuthContext) {
      const rows = await many(
        db,
        sql`select id, kind, title, link, created_at, read_at from notifications where user_id = ${actor.userId} order by created_at desc limit 100`,
        z.object({
          id: bigintNumber,
          kind: z.string(),
          title: z.string(),
          link: z.string().nullable(),
          created_at: timestamptz,
          read_at: nullableTimestamptz,
        }),
      );
      const unread = await one(
        db,
        sql`select count(*)::int as n from notifications where user_id = ${actor.userId} and read_at is null`,
        z.object({ n: z.number() }),
      );
      return {
        items: rows.map((r) => ({
          id: String(r.id),
          kind: r.kind,
          title: r.title,
          link: r.link,
          createdAt: r.created_at,
          readAt: r.read_at,
        })),
        unread: unread.n,
      };
    },
    async markNotifications(actor: AuthContext, id: string) {
      await run(
        db,
        id === 'all'
          ? sql`update notifications set read_at = now() where user_id = ${actor.userId} and read_at is null`
          : sql`update notifications set read_at = now() where user_id = ${actor.userId} and id = ${id}::bigint and read_at is null`,
      );
    },
    async counts(actor: AuthContext) {
      return one(
        db,
        sql`select (select count(*)::int from message_recipients where recipient_id = ${actor.userId} and read_at is null) as unread_messages,
                   (select count(*)::int from notifications where user_id = ${actor.userId} and read_at is null) as unread_notifications,
                   (select count(*)::int from tasks where assigned_to = ${actor.userId} and status in ('open', 'in_progress')) as open_tasks`,
        z
          .object({
            unread_messages: z.number(),
            unread_notifications: z.number(),
            open_tasks: z.number(),
          })
          .transform((r) => ({
            unreadMessages: r.unread_messages,
            unreadNotifications: r.unread_notifications,
            openTasks: r.open_tasks,
          })),
      );
    },

    async notices() {
      const rows = await many(
        db,
        sql`select n.id, n.title, n.body, ${staffName(sql`n.published_by`)} as published_by, n.published_at, n.expires_on::text as expires_on
              from notices n where n.expires_on is null or n.expires_on >= ${TODAY} order by n.published_at desc limit 50`,
        z.object({
          id: z.uuid(),
          title: z.string(),
          body: z.string(),
          published_by: z.string(),
          published_at: timestamptz,
          expires_on: dateText.nullable(),
        }),
      );
      return rows.map((r) => ({
        id: r.id,
        title: r.title,
        body: r.body,
        publishedBy: r.published_by,
        publishedAt: r.published_at,
        expiresOn: r.expires_on,
      }));
    },
    async publishNotice(
      actor: AuthContext,
      input: { title: string; body: string; expiresOn?: string | undefined },
      meta: RequestMeta,
    ) {
      await transaction(db, async (tx) => {
        const row = await one(
          tx,
          sql`insert into notices (title, body, published_by, expires_on) values (${input.title}, ${input.body}, ${actor.userId}, ${input.expiresOn ?? null}) returning id`,
          z.object({ id: z.uuid() }),
        );
        await run(
          tx,
          sql`insert into notifications (user_id, kind, title, link)
              select id, 'notice', ${`Notice: ${input.title}`.slice(0, 200)}, '/inbox/notices' from users where status = 'active' and id <> ${actor.userId}`,
        );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'notice.published',
          entityType: 'notice',
          entityId: row.id,
        });
      });
      return this.notices();
    },

    async tasks(actor: AuthContext) {
      const rows = await many(
        db,
        sql`${TASK_SELECT} where t.assigned_to = ${actor.userId} or t.created_by = ${actor.userId}
             order by t.status in ('done', 'cancelled'), t.due_date nulls last, t.created_at desc limit 300`,
        taskRow,
      );
      return rows.map(toTask);
    },
    async createTask(
      actor: AuthContext,
      input: {
        title: string;
        details?: string | undefined;
        assignedTo: string;
        dueDate?: string | undefined;
      },
      meta: RequestMeta,
    ) {
      const id = await transaction(db, async (tx) => {
        const u = await maybeOne(
          tx,
          sql`select id from users where id = ${input.assignedTo} and status = 'active'`,
          z.object({ id: z.uuid() }),
        );
        if (!u) throw unprocessable('Choose an active staff member.');
        const row = await one(
          tx,
          sql`insert into tasks (title, details, assigned_to, created_by, due_date) values (${input.title}, ${input.details ?? null}, ${input.assignedTo}, ${actor.userId}, ${input.dueDate ?? null}) returning id`,
          z.object({ id: z.uuid() }),
        );
        if (input.assignedTo !== actor.userId)
          await notify(
            tx,
            input.assignedTo,
            'task.assigned',
            `New task: ${input.title}`,
            '/inbox/tasks',
          );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'task.created',
          entityType: 'task',
          entityId: row.id,
        });
        return row.id;
      });
      return toTask(await one(db, sql`${TASK_SELECT} where t.id = ${id}`, taskRow));
    },
    async updateTask(
      actor: AuthContext,
      id: string,
      status: 'open' | 'in_progress' | 'done' | 'cancelled',
      meta: RequestMeta,
    ) {
      await transaction(db, async (tx) => {
        const t = await maybeOne(
          tx,
          sql`select assigned_to, created_by, title from tasks where id = ${id} for update`,
          z.object({ assigned_to: z.uuid(), created_by: z.uuid(), title: z.string() }),
        );
        if (!t || (t.assigned_to !== actor.userId && t.created_by !== actor.userId))
          throw notFound();
        if (status === 'cancelled' && t.created_by !== actor.userId)
          throw forbidden('Only the person who created a task can cancel it.');
        await run(
          tx,
          sql`update tasks set status = ${status}, completed_at = case when ${status} = 'done' then now() else null end where id = ${id}`,
        );
        if (status === 'done' && t.created_by !== actor.userId)
          await notify(tx, t.created_by, 'task.done', `Task done: ${t.title}`, '/inbox/tasks');
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'task.updated',
          entityType: 'task',
          entityId: id,
          changes: { status },
        });
      });
      return toTask(await one(db, sql`${TASK_SELECT} where t.id = ${id}`, taskRow));
    },
  };
}

export type CommsService = ReturnType<typeof createCommsService>;
