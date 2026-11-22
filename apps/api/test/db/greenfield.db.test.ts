import {
  doctorListSchema,
  doctorSchema,
  labTestListSchema,
  patientSummarySchema,
  serviceListSchema,
} from '@hospitalos/contracts';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { one, run } from '../../src/db/sql';

import {
  bearer,
  createTestUser,
  signedIn,
  startTestApi,
  unique,
  type Session,
  type TestApi,
} from './api-support';

/**
 * Greenfield set-up: a new hospital configures its own master data through the API (all synthetic
 * values here), and registration records privacy-notice consent once a notice is published.
 */
let api: TestApi;
let adm: Session;
let rec: Session;
let fin: Session;

beforeAll(async () => {
  api = await startTestApi();
  adm = await signedIn(api, ['ADM']);
  rec = await signedIn(api, ['REC']);
  fin = await signedIn(api, ['FIN']);
});
afterAll(async () => {
  // Leave hospitalos_test as it was for the other test files.
  await run(
    api.owner,
    sql`update hospital_settings set privacy_notice_version = null, privacy_notice_text = null where id = 1`,
  );
  await api.close();
});

const post = (path: string, s: Session) => request(api.app).post(`/api/v1${path}`).set(bearer(s));
const get = (path: string, s: Session) => request(api.app).get(`/api/v1${path}`).set(bearer(s));

describe('master data', () => {
  it('creates a doctor profile only for an active staff account holding the Doctor role', async () => {
    const plain = await createTestUser(api.owner, { roles: ['NUR'], departmentCode: 'GENMED' });
    const body = (userId: string) => ({
      userId,
      departmentCode: 'GENMED',
      specialty: 'Synthetic Medicine',
      registrationNo: `SYN-${unique()}`,
      defaultSlotMinutes: 20,
      consultationFeePaise: 45_000,
      reason: 'New doctor joining (synthetic)',
    });
    const noRole = await post('/doctors', adm).send(body(plain.id));
    expect(noRole.status).toBe(422);
    const doc = await createTestUser(api.owner, { roles: ['DOC'], departmentCode: 'GENMED' });
    expect((await post('/doctors', rec).send(body(doc.id))).status).toBe(403);
    const created = await post('/doctors', adm).send(body(doc.id));
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const d = doctorSchema.parse(created.body);
    expect(d.consultationFeePaise).toBe(45_000);
    expect(d.defaultSlotMinutes).toBe(20);
    expect(
      doctorListSchema.parse((await get('/doctors', rec)).body).items.map((x) => x.id),
    ).toContain(d.id);
    expect((await post('/doctors', adm).send(body(doc.id))).status).toBe(409);
    const nonClinical = await createTestUser(api.owner, { roles: ['DOC'] });
    expect(
      (await post('/doctors', adm).send({ ...body(nonClinical.id), departmentCode: 'ADMIN' }))
        .status,
    ).toBe(422);
  });

  it('creates services with their rate (price managers only) and refuses duplicate codes', async () => {
    const code = `PROC-${unique().toUpperCase().slice(-8)}`;
    const s = {
      code,
      name: 'Synthetic dressing',
      kind: 'procedure',
      pricePaise: 20_000,
      reason: 'Rate card (synthetic)',
    };
    const doc = await signedIn(api, ['DOC']);
    expect((await post('/services', doc).send(s)).status).toBe(403);
    expect((await post('/services', fin).send(s)).status).toBe(201);
    expect((await post('/services', fin).send(s)).status).toBe(409);
    const list = serviceListSchema.parse((await get('/services', fin)).body);
    expect(list.items.find((x) => x.code === code)?.pricePaise).toBe(20_000);
  });

  it('creates a laboratory test with its service and parameters; needs settings and price permissions', async () => {
    const code = `T${unique().toUpperCase().slice(-8)}`;
    const t = {
      code,
      name: 'Synthetic electrolytes',
      sampleType: 'serum',
      turnaroundHours: 6,
      pricePaise: 40_000,
      parameters: [
        { name: 'Sodium', unit: 'mmol/L', refLow: 135, refHigh: 145 },
        { name: 'Potassium', unit: 'mmol/L', refLow: 3.5, refHigh: 5.1 },
      ],
      reason: 'Laboratory catalogue (synthetic)',
    };
    expect((await post('/lab-tests', fin).send(t)).status).toBe(403); // price only, no settings permission
    expect(
      (
        await post('/lab-tests', adm).send({
          ...t,
          parameters: [{ name: 'X', refLow: 5, refHigh: 1 }],
        })
      ).status,
    ).toBe(422);
    const created = await post('/lab-tests', adm).send(t);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const doctor = await signedIn(api, ['DOC']);
    const found = labTestListSchema
      .parse((await get('/lab-tests', doctor)).body)
      .items.find((x) => x.code === code);
    expect(found?.pricePaise).toBe(40_000);
    expect(found?.parameters.map((p) => p.name)).toEqual(['Sodium', 'Potassium']);
    expect((await post('/lab-tests', adm).send(t)).status).toBe(409);
    const audit = await one(
      api.owner,
      sql`select count(*)::int as n from audit_logs where action = 'lab_test.created' and entity_id = ${z.object({ id: z.uuid() }).parse(created.body).id}`,
      z.object({ n: z.number() }),
    );
    expect(audit.n).toBe(1);
  });

  it('stores the hospital profile shown on receipts', async () => {
    const res = await request(api.app)
      .patch('/api/v1/admin/settings/operational')
      .set(bearer(adm))
      .send({
        address: '1 Synthetic Road, Testpur',
        phone: '+91 80 0000 0000',
        registrationNo: 'SYN-REG-1',
        receiptFooter: 'Synthetic footer',
        reason: 'Hospital profile (synthetic)',
      });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const h = z
      .object({
        address: z.string().nullable(),
        registrationNo: z.string().nullable(),
        receiptFooter: z.string().nullable(),
      })
      .parse((await get('/hospital', rec)).body);
    expect(h).toMatchObject({
      address: '1 Synthetic Road, Testpur',
      registrationNo: 'SYN-REG-1',
      receiptFooter: 'Synthetic footer',
    });
  });
});

describe('privacy notice and consent at registration', () => {
  const patient = () => ({
    firstName: 'Consent',
    lastName: unique('Test'),
    dob: '1991-05-06',
    sex: 'female',
    phone: `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`,
    confirmNotDuplicate: true,
  });

  it('once a notice is published, registration requires acknowledgement of that exact version', async () => {
    const published = await request(api.app)
      .patch('/api/v1/admin/settings/operational')
      .set(bearer(adm))
      .send({
        privacyNotice: {
          version: 'v1',
          text: 'We use your information to provide care (synthetic notice text).',
        },
        reason: 'Publish notice (synthetic)',
      });
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    const h = z
      .object({ privacyNotice: z.object({ version: z.string(), text: z.string() }).nullable() })
      .parse((await get('/hospital', rec)).body);
    expect(h.privacyNotice?.version).toBe('v1');

    expect((await post('/patients', rec).send(patient())).status).toBe(422);
    expect(
      (await post('/patients', rec).send({ ...patient(), privacyNoticeVersion: 'v0' })).status,
    ).toBe(422);
    const ok = await post('/patients', rec).send({ ...patient(), privacyNoticeVersion: 'v1' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const p = patientSummarySchema.parse(ok.body);
    expect(p.consent?.noticeVersion).toBe('v1');
    expect(p.mrn).toMatch(/\S+/);

    // A new notice version: existing patients acknowledge it later; it is audited.
    await request(api.app)
      .patch('/api/v1/admin/settings/operational')
      .set(bearer(adm))
      .send({
        privacyNotice: {
          version: 'v2',
          text: 'Updated synthetic privacy notice text for testing.',
        },
        reason: 'Notice update (synthetic)',
      })
      .expect(200);
    expect(
      (await post(`/patients/${p.id}/consent`, rec).send({ privacyNoticeVersion: 'v1' })).status,
    ).toBe(422);
    const re = await post(`/patients/${p.id}/consent`, rec).send({ privacyNoticeVersion: 'v2' });
    expect(re.status).toBe(200);
    expect(patientSummarySchema.parse(re.body).consent?.noticeVersion).toBe('v2');
    const audit = await one(
      api.owner,
      sql`select count(*)::int as n from audit_logs where action = 'patient.consent_recorded' and patient_id = ${p.id}`,
      z.object({ n: z.number() }),
    );
    expect(audit.n).toBe(1);
    // The notice text itself is not copied into the audit trail.
    const pub = await one(
      api.owner,
      sql`select changes::text as c from audit_logs where action = 'settings.privacy_notice_published' order by id desc limit 1`,
      z.object({ c: z.string() }),
    );
    expect(pub.c).toContain('v2');
    expect(pub.c).not.toContain('Updated synthetic privacy notice');
    // Phone numbers are not identifiers: two people may share one (family phone).
    const shared = patient();
    const first = await post('/patients', rec).send({ ...shared, privacyNoticeVersion: 'v2' });
    const second = await post('/patients', rec).send({
      ...patient(),
      phone: shared.phone,
      privacyNoticeVersion: 'v2',
    });
    expect([first.status, second.status]).toEqual([201, 201]);
    expect(patientSummarySchema.parse(first.body).mrn).not.toBe(
      patientSummarySchema.parse(second.body).mrn,
    );
  });
});
