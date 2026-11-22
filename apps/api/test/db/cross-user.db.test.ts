import { encounterSchema, prescriptionSchema } from '@hospitalos/contracts';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { one } from '../../src/db/sql';

import {
  bearer,
  createTestDoctor,
  idem,
  registerPatient,
  signedIn,
  startTestApi,
  type Session,
  type TestApi,
  type TestDoctor,
} from './api-support';

/**
 * Resource-level authorization: a user who holds the right permission still cannot reach records
 * outside their own care relationship or ownership. The API answers 404 (it does not reveal that
 * the record exists) or 403 when the permission itself is missing.
 */
let api: TestApi;
let rec: Session;
let adm: Session;
let pha: Session;
let doctorA: TestDoctor;
let doctorB: TestDoctor;
let nurse: Session & { user: { id: string } };
let patient: { id: string; mrn: string };
let appointmentId: string;
let encounterId: string;
let prescriptionId: string;

const get = (path: string, s: Session) => request(api.app).get(`/api/v1${path}`).set(bearer(s));
const post = (path: string, s: Session) => request(api.app).post(`/api/v1${path}`).set(bearer(s));

beforeAll(async () => {
  api = await startTestApi();
  rec = await signedIn(api, ['REC']);
  adm = await signedIn(api, ['ADM']);
  pha = await signedIn(api, ['PHA']);
  nurse = await signedIn(api, ['NUR']);
  doctorA = await createTestDoctor(api);
  doctorB = await createTestDoctor(api);
  patient = await registerPatient(api, rec);
  const walkIn = await post('/appointments/walk-in', rec)
    .set(idem())
    .send({ patientId: patient.id, doctorId: doctorA.doctorId });
  expect(walkIn.status, JSON.stringify(walkIn.body)).toBe(201);
  appointmentId = z.object({ id: z.uuid() }).parse(walkIn.body).id;
  const started = await post('/encounters', doctorA.session).send({ appointmentId });
  expect(started.status, JSON.stringify(started.body)).toBe(201);
  encounterId = encounterSchema.parse(started.body).id;
  const med = await one(
    api.owner,
    sql`select si.id from stock_items si join medicine_products mp on mp.stock_item_id = si.id where si.active order by si.sku limit 1`,
    z.object({ id: z.uuid() }),
  );
  const rx = await post(`/encounters/${encounterId}/prescriptions`, doctorA.session).send({
    allergyAcknowledged: true,
    items: [
      {
        stockItemId: med.id,
        dose: '1 tablet',
        frequency: 'once daily',
        route: 'oral',
        qtyPrescribed: 3,
      },
    ],
  });
  expect(rx.status, JSON.stringify(rx.body)).toBe(201);
  prescriptionId = prescriptionSchema.parse(rx.body).id;
});

afterAll(async () => {
  await api.close();
});

describe('another doctor (same permissions, no care relationship)', () => {
  it('cannot read the chart or the consultation', async () => {
    expect((await get(`/patients/${patient.id}/chart`, doctorA.session)).status).toBe(200);
    expect((await get(`/patients/${patient.id}/chart`, doctorB.session)).status).toBe(404);
    expect((await get(`/encounters/${encounterId}`, doctorB.session)).status).toBe(404);
  });

  it("cannot write to, start, or complete another doctor's consultation", async () => {
    expect(
      (
        await post(`/encounters/${encounterId}/notes`, doctorB.session).send({
          kind: 'symptoms',
          body: 'Not mine',
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await post(`/encounters/${encounterId}/diagnoses`, doctorB.session).send({
          description: 'Not mine',
        })
      ).status,
    ).toBe(404);
    expect((await post(`/encounters/${encounterId}/complete`, doctorB.session)).status).toBe(404);
    expect((await post('/encounters', doctorB.session).send({ appointmentId })).status).toBe(404);
    // Nothing was written by the refused requests.
    const notes = await one(
      api.owner,
      sql`select count(*)::int as n from clinical_notes where encounter_id = ${encounterId}`,
      z.object({ n: z.number() }),
    );
    expect(notes.n).toBe(0);
  });

  it("cannot cancel another doctor's prescription", async () => {
    expect(
      (
        await post(`/prescriptions/${prescriptionId}/cancel`, doctorB.session).send({
          reason: 'Not mine at all',
        })
      ).status,
    ).toBe(404);
    const rx = await one(
      api.owner,
      sql`select status from prescriptions where id = ${prescriptionId}`,
      z.object({ status: z.string() }),
    );
    expect(rx.status).toBe('issued');
  });
});

describe('nurses see only patients in sessions they are assigned to', () => {
  it('an unassigned nurse is refused; after assignment to that session the chart opens', async () => {
    expect((await get(`/patients/${patient.id}/chart`, nurse)).status).toBe(404);
    expect((await post('/vitals', nurse).send({ appointmentId, pulse: 80 })).status).toBe(404);
    const schedule = await one(
      api.owner,
      sql`select doctor_schedule_id as id from appointments where id = ${appointmentId}`,
      z.object({ id: z.uuid().nullable() }),
    );
    const scheduleId =
      schedule.id ??
      (
        await one(
          api.owner,
          sql`select s.id from doctor_schedules s where s.doctor_id = ${doctorA.doctorId}
                and s.weekday = extract(isodow from (now() at time zone 'Asia/Kolkata')::date) limit 1`,
          z.object({ id: z.uuid() }),
        )
      ).id;
    const today = await one(
      api.owner,
      sql`select ((now() at time zone 'Asia/Kolkata')::date)::text as d`,
      z.object({ d: z.string() }),
    );
    const assign = await post('/nurse-assignments', adm).send({
      nurseUserId: nurse.user.id,
      doctorScheduleId: scheduleId,
      sessionDate: today.d,
    });
    expect(assign.status, JSON.stringify(assign.body)).toBe(201);
    expect((await get(`/patients/${patient.id}/chart`, nurse)).status).toBe(200);
    expect((await post('/vitals', nurse).send({ appointmentId, pulse: 80 })).status).toBe(201);
  });
});

describe('roles without clinical access', () => {
  it('reception lacks the permission (403); the pharmacist has no care relationship (404)', async () => {
    expect((await get(`/patients/${patient.id}/chart`, rec)).status).toBe(403);
    expect((await get(`/encounters/${encounterId}`, rec)).status).toBe(403);
    expect((await get(`/patients/${patient.id}/chart`, pha)).status).toBe(404);
    // The pharmacist can still open the prescription to dispense it (its own workflow).
    expect((await get(`/prescriptions/${prescriptionId}`, pha)).status).toBe(200);
  });
});

describe('per-user data', () => {
  it("one user cannot mark another user's notification as read", async () => {
    await one(
      api.owner,
      sql`insert into notifications (user_id, kind, title) values (${doctorA.user.id}, 'test.kind', 'Private to doctor A') returning id`,
      z.object({ id: z.union([z.string(), z.number()]) }),
    );
    const row = await one(
      api.owner,
      sql`select id::text as id from notifications where user_id = ${doctorA.user.id} and kind = 'test.kind' order by id desc limit 1`,
      z.object({ id: z.string() }),
    );
    expect((await post('/notifications/read', doctorB.session).send({ id: row.id })).status).toBe(
      204,
    );
    const still = await one(
      api.owner,
      sql`select read_at is null as unread from notifications where id = ${row.id}::bigint`,
      z.object({ unread: z.boolean() }),
    );
    expect(still.unread).toBe(true);
    const listB = z
      .object({ items: z.array(z.object({ title: z.string() })) })
      .parse((await get('/notifications', doctorB.session)).body);
    expect(listB.items.map((i) => i.title)).not.toContain('Private to doctor A');
  });

  it('every successful clinical read is in the audit trail with the patient', async () => {
    await get(`/encounters/${encounterId}`, doctorA.session).expect(200);
    const audit = await one(
      api.owner,
      sql`select count(*)::int as n from audit_logs where patient_id = ${patient.id} and actor_user_id = ${doctorA.user.id} and action = 'encounter.viewed'`,
      z.object({ n: z.number() }),
    );
    expect(audit.n).toBeGreaterThan(0);
  });
});
