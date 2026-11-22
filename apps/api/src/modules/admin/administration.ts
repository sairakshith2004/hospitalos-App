import {
  adminDepartmentListSchema,
  auditListSchema,
  auditQuerySchema,
  departmentRequestSchema,
  departmentUpdateRequestSchema,
  hospitalSettingsSchema,
  operationalSettingsRequestSchema,
  PERMISSIONS,
  ROLE_CODES,
  ROLE_NAMES,
  ROLE_PERMISSIONS,
  securitySettingsRequestSchema,
  systemHealthSchema,
} from '@hospitalos/contracts';
import { sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';

import { userActor, writeAudit } from '../../audit';
import { authOf, metaOf } from '../../http/context';
import { idParam } from '../../http/params';
import {
  bigintNumber,
  many,
  maybeOne,
  one,
  run,
  timestamptz,
  transaction,
  type Db,
} from '../../db/sql';
import { requireAnyPermission, requirePermission } from '../../middleware/authenticate';
import type { SettingsProvider } from '../../settings';
import { APP_VERSION } from '../../version';
import { notFound } from '../shared/access';
import { conflict, staffName } from '../shared/ops';

const settingsRow = z.object({
  name: z.string(),
  timezone: z.string(),
  currency: z.string(),
  near_expiry_days: z.number(),
  care_window_before_days: z.number(),
  care_window_after_days: z.number(),
  follow_up_grace_days: z.number(),
  prescription_validity_days: z.number(),
  access_token_minutes: z.number(),
  session_idle_minutes: z.number(),
  session_absolute_hours: z.number(),
  login_lockout_failures: z.number(),
  login_lockout_minutes: z.number(),
  address: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  registration_no: z.string().nullable(),
  gstin: z.string().nullable(),
  receipt_footer: z.string().nullable(),
  privacy_notice_version: z.string().nullable(),
  privacy_notice_text: z.string().nullable(),
});

async function readSettings(db: Db) {
  const r = await one(
    db,
    sql`select *, email::text as email from hospital_settings where id = 1`,
    settingsRow,
  );
  return {
    name: r.name,
    timezone: r.timezone,
    currency: r.currency,
    nearExpiryDays: r.near_expiry_days,
    careWindowBeforeDays: r.care_window_before_days,
    careWindowAfterDays: r.care_window_after_days,
    followUpGraceDays: r.follow_up_grace_days,
    prescriptionValidityDays: r.prescription_validity_days,
    accessTokenMinutes: r.access_token_minutes,
    sessionIdleMinutes: r.session_idle_minutes,
    sessionAbsoluteHours: r.session_absolute_hours,
    loginLockoutFailures: r.login_lockout_failures,
    loginLockoutMinutes: r.login_lockout_minutes,
    address: r.address,
    phone: r.phone,
    email: r.email,
    registrationNo: r.registration_no,
    gstin: r.gstin,
    receiptFooter: r.receipt_footer,
    privacyNoticeVersion: r.privacy_notice_version,
    privacyNoticeText: r.privacy_notice_text,
  };
}

/**
 * Hospital administration (W5): settings, departments, the role matrix (read-only: roles and
 * permissions are the canonical catalogue in @hospitalos/contracts, not editable data), system
 * health, the full audit trail and per-patient access history.
 */
export function administrationRouter(db: Db, settings: SettingsProvider): Router {
  const router = Router();
  const started = Date.now();

  router.get(
    '/admin/settings',
    requireAnyPermission([
      'system_settings:manage',
      'operational_settings:manage',
      'security_settings:manage',
    ]),
    async (_req, res) => {
      res
        .set('Cache-Control', 'no-store')
        .json(hospitalSettingsSchema.parse(await readSettings(db)));
    },
  );
  router.patch(
    '/admin/settings/operational',
    requireAnyPermission(['system_settings:manage', 'operational_settings:manage']),
    async (req, res) => {
      const body = operationalSettingsRequestSchema.parse(req.body);
      const { reason, ...changes } = body;
      await transaction(db, async (tx) => {
        await run(
          tx,
          sql`update hospital_settings set name = coalesce(${changes.name ?? null}, name),
                   near_expiry_days = coalesce(${changes.nearExpiryDays ?? null}::int, near_expiry_days),
                   care_window_before_days = coalesce(${changes.careWindowBeforeDays ?? null}::int, care_window_before_days),
                   care_window_after_days = coalesce(${changes.careWindowAfterDays ?? null}::int, care_window_after_days),
                   follow_up_grace_days = coalesce(${changes.followUpGraceDays ?? null}::int, follow_up_grace_days),
                   prescription_validity_days = coalesce(${changes.prescriptionValidityDays ?? null}::int, prescription_validity_days),
                   address = coalesce(${changes.address ?? null}, address),
                   phone = coalesce(${changes.phone ?? null}, phone),
                   email = coalesce(${changes.email ?? null}::citext, email),
                   registration_no = coalesce(${changes.registrationNo ?? null}, registration_no),
                   gstin = coalesce(${changes.gstin ?? null}, gstin),
                   receipt_footer = coalesce(${changes.receiptFooter ?? null}, receipt_footer),
                   privacy_notice_version = coalesce(${changes.privacyNotice?.version ?? null}, privacy_notice_version),
                   privacy_notice_text = coalesce(${changes.privacyNotice?.text ?? null}, privacy_notice_text)
             where id = 1`,
        );
        // The notice text itself is not copied into the audit trail; its version is.
        const { privacyNotice, ...rest } = changes;
        await writeAudit(tx, userActor(authOf(req).userId), metaOf(req), {
          action: privacyNotice
            ? 'settings.privacy_notice_published'
            : 'settings.operational_updated',
          entityType: 'hospital_settings',
          entityId: '1',
          changes: {
            ...rest,
            ...(privacyNotice ? { privacyNoticeVersion: privacyNotice.version } : {}),
          },
          reason,
        });
      });
      settings.invalidate();
      res.json(hospitalSettingsSchema.parse(await readSettings(db)));
    },
  );
  router.patch(
    '/admin/settings/security',
    requirePermission('security_settings:manage'),
    async (req, res) => {
      const body = securitySettingsRequestSchema.parse(req.body);
      const { reason, ...changes } = body;
      await transaction(db, async (tx) => {
        await run(
          tx,
          sql`update hospital_settings set access_token_minutes = coalesce(${changes.accessTokenMinutes ?? null}::int, access_token_minutes),
                   session_idle_minutes = coalesce(${changes.sessionIdleMinutes ?? null}::int, session_idle_minutes),
                   session_absolute_hours = coalesce(${changes.sessionAbsoluteHours ?? null}::int, session_absolute_hours),
                   login_lockout_failures = coalesce(${changes.loginLockoutFailures ?? null}::int, login_lockout_failures),
                   login_lockout_minutes = coalesce(${changes.loginLockoutMinutes ?? null}::int, login_lockout_minutes)
             where id = 1`,
        );
        await writeAudit(tx, userActor(authOf(req).userId), metaOf(req), {
          action: 'settings.security_updated',
          entityType: 'hospital_settings',
          entityId: '1',
          changes,
          reason,
        });
      });
      settings.invalidate();
      res.json(hospitalSettingsSchema.parse(await readSettings(db)));
    },
  );

  const departmentList = () =>
    many(
      db,
      sql`select d.id, d.code, d.name, d.is_clinical, d.active, (select count(*)::int from employees e where e.department_id = d.id and e.employment_status <> 'exited') as staff
            from departments d order by d.active desc, d.name`,
      z.object({
        id: z.uuid(),
        code: z.string(),
        name: z.string(),
        is_clinical: z.boolean(),
        active: z.boolean(),
        staff: z.number(),
      }),
    ).then((rows) =>
      rows.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        isClinical: r.is_clinical,
        active: r.active,
        staff: r.staff,
      })),
    );

  router.get(
    '/admin/departments',
    requireAnyPermission(['department:manage', 'employee:manage', 'user:create']),
    async (_req, res) => {
      res
        .set('Cache-Control', 'no-store')
        .json(adminDepartmentListSchema.parse({ items: await departmentList() }));
    },
  );
  router.post('/admin/departments', requirePermission('department:manage'), async (req, res) => {
    const body = departmentRequestSchema.parse(req.body);
    await transaction(db, async (tx) => {
      const dup = await maybeOne(
        tx,
        sql`select id from departments where code = ${body.code} or lower(name) = lower(${body.name})`,
        z.object({ id: z.uuid() }),
      );
      if (dup) throw conflict('A department with this code or name already exists.');
      const row = await one(
        tx,
        sql`insert into departments (code, name, is_clinical, created_by) values (${body.code}, ${body.name}, ${body.isClinical}, ${authOf(req).userId}) returning id`,
        z.object({ id: z.uuid() }),
      );
      await writeAudit(tx, userActor(authOf(req).userId), metaOf(req), {
        action: 'department.created',
        entityType: 'department',
        entityId: row.id,
        changes: body,
      });
    });
    res.status(201).json(adminDepartmentListSchema.parse({ items: await departmentList() }));
  });
  router.patch(
    '/admin/departments/:id',
    requirePermission('department:manage'),
    async (req, res) => {
      const id = idParam(req.params.id);
      const body = departmentUpdateRequestSchema.parse(req.body);
      const { reason, ...changes } = body;
      await transaction(db, async (tx) => {
        const n = await run(
          tx,
          sql`update departments set name = coalesce(${changes.name ?? null}, name), is_clinical = coalesce(${changes.isClinical ?? null}::boolean, is_clinical),
                   active = coalesce(${changes.active ?? null}::boolean, active), updated_by = ${authOf(req).userId} where id = ${id}`,
        );
        if (n === 0) throw notFound();
        await writeAudit(tx, userActor(authOf(req).userId), metaOf(req), {
          action: 'department.updated',
          entityType: 'department',
          entityId: id,
          changes,
          reason,
        });
      });
      res.json(adminDepartmentListSchema.parse({ items: await departmentList() }));
    },
  );

  router.get(
    '/admin/role-matrix',
    requireAnyPermission(['role:manage', 'user_role:assign', 'audit:read']),
    (_req, res) => {
      res.json({
        permissions: PERMISSIONS,
        roles: ROLE_CODES.map((code) => ({
          code,
          name: ROLE_NAMES[code],
          permissions: ROLE_PERMISSIONS[code],
        })),
      });
    },
  );

  router.get(
    '/admin/system',
    requireAnyPermission(['system_settings:manage', 'operations:oversee', 'audit:read']),
    async (_req, res) => {
      const dbInfo = await one(
        db,
        sql`select current_database() as name, pg_database_size(current_database()) as size, current_setting('server_version') as version,
                 (select count(*)::int from schema_migrations) as migrations,
                 (select count(*)::int from patients) as patients, (select count(*)::int from users) as users, (select count(*) from audit_logs) as audit, now() as now`,
        z.object({
          name: z.string(),
          size: bigintNumber,
          version: z.string(),
          migrations: z.number(),
          patients: z.number(),
          users: z.number(),
          audit: bigintNumber,
          now: timestamptz,
        }),
      );
      res.set('Cache-Control', 'no-store').json(
        systemHealthSchema.parse({
          version: APP_VERSION,
          nodeVersion: process.version,
          uptimeSeconds: Math.floor((Date.now() - started) / 1000),
          database: {
            name: dbInfo.name,
            sizeBytes: dbInfo.size,
            migrations: dbInfo.migrations,
            serverVersion: dbInfo.version,
          },
          counts: { patients: dbInfo.patients, users: dbInfo.users, auditEvents: dbInfo.audit },
          serverTime: dbInfo.now,
        }),
      );
    },
  );

  const auditRow = z.object({
    id: bigintNumber,
    occurred_at: timestamptz,
    action: z.string(),
    actor: z.string(),
    actor_user_id: z.uuid().nullable(),
    entity_type: z.string(),
    entity_id: z.string().nullable(),
    patient_id: z.uuid().nullable(),
    reason: z.string().nullable(),
    ip: z.string().nullable(),
  });
  const toAudit = (r: z.infer<typeof auditRow>) => ({
    id: String(r.id),
    occurredAt: r.occurred_at,
    action: r.action,
    actor: r.actor,
    actorUserId: r.actor_user_id,
    entityType: r.entity_type,
    entityId: r.entity_id,
    patientId: r.patient_id,
    reason: r.reason,
    ip: r.ip,
  });
  router.get('/admin/audit', requirePermission('audit:read'), async (req, res) => {
    const q = auditQuerySchema.parse(req.query);
    const actionPattern = q.action ? `${q.action.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const rows = await many(
      db,
      sql`select a.id, a.occurred_at, a.action, coalesce(${staffName(sql`a.actor_user_id`)}, a.actor_label, 'system') as actor, a.actor_user_id,
                 a.entity_type, a.entity_id, a.patient_id, a.reason, a.ip
            from audit_logs a
           where (${actionPattern}::text is null or a.action like ${actionPattern})
             and (${q.entityType ?? null}::text is null or a.entity_type = ${q.entityType ?? null})
             and (${q.actorUserId ?? null}::uuid is null or a.actor_user_id = ${q.actorUserId ?? null}::uuid)
             and (${q.patientId ?? null}::uuid is null or a.patient_id = ${q.patientId ?? null}::uuid)
             and (${q.from ?? null}::date is null or (a.occurred_at at time zone 'Asia/Kolkata')::date >= ${q.from ?? null}::date)
             and (${q.to ?? null}::date is null or (a.occurred_at at time zone 'Asia/Kolkata')::date <= ${q.to ?? null}::date)
           order by a.occurred_at desc, a.id desc limit ${q.limit}`,
      auditRow,
    );
    res.set('Cache-Control', 'no-store').json(auditListSchema.parse({ items: rows.map(toAudit) }));
  });

  /** Who looked at or changed one patient's record (audit rows carrying the patient id). */
  router.get('/patients/:id/access-history', requirePermission('audit:read'), async (req, res) => {
    const id = idParam(req.params.id);
    const rows = await many(
      db,
      sql`select a.id, a.occurred_at, a.action, coalesce(${staffName(sql`a.actor_user_id`)}, a.actor_label, 'system') as actor, a.actor_user_id,
                 a.entity_type, a.entity_id, a.patient_id, a.reason, a.ip
            from audit_logs a where a.patient_id = ${id} order by a.occurred_at desc, a.id desc limit 500`,
      auditRow,
    );
    res.set('Cache-Control', 'no-store').json(auditListSchema.parse({ items: rows.map(toAudit) }));
  });

  return router;
}
