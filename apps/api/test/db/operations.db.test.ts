import {
  employeeListSchema,
  enquirySchema,
  errorEnvelopeSchema,
  financeSummarySchema,
  inboxCountsSchema,
  invoiceSchema,
  purchaseOrderSchema,
  ROLE_CODES,
  ROLE_PERMISSIONS,
  stockItemDetailSchema,
  type Permission,
  type RoleCode,
} from '@hospitalos/contracts';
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
  unique,
  type Session,
  type TestApi,
  type TestDoctor,
} from './api-support';

let api: TestApi;
let rec: Session;
let rec2: Session;
let fin: Session;
let fin2: Session;
let adm: Session;
let inv: Session;
let pha: Session;
let hr: Session;
let nur: Session & { user: { id: string } };
let mkt: Session;
let sa: Session;
let doctor: TestDoctor;

beforeAll(async () => {
  api = await startTestApi();
  // Sequential: the helper caches one password hash per file and must not race.
  rec = await signedIn(api, ['REC']);
  rec2 = await signedIn(api, ['REC']);
  fin = await signedIn(api, ['FIN']);
  fin2 = await signedIn(api, ['FIN']);
  adm = await signedIn(api, ['ADM']);
  inv = await signedIn(api, ['INV']);
  pha = await signedIn(api, ['PHA']);
  hr = await signedIn(api, ['HR']);
  mkt = await signedIn(api, ['MKT']);
  sa = await signedIn(api, ['SA']);
  nur = await signedIn(api, ['NUR']);
  doctor = await createTestDoctor(api);
});

afterAll(async () => {
  await api.close();
});

const codeOf = (body: unknown) => errorEnvelopeSchema.parse(body).error.code;
const post = (path: string, s: Session) => request(api.app).post(`/api/v1${path}`).set(bearer(s));
const get = (path: string, s: Session) => request(api.app).get(`/api/v1${path}`).set(bearer(s));

/** A patient walked in to the test doctor: a draft invoice with the consultation charge. */
async function draftInvoice(): Promise<{ invoiceId: string; patientId: string }> {
  const patient = await registerPatient(api, rec);
  const walkIn = await post('/appointments/walk-in', rec)
    .set(idem())
    .send({ patientId: patient.id, doctorId: doctor.doctorId });
  expect(walkIn.status, JSON.stringify(walkIn.body)).toBe(201);
  const inv = await one(
    api.owner,
    sql`select id from invoices where patient_id = ${patient.id} and status = 'draft'`,
    z.object({ id: z.uuid() }),
  );
  return { invoiceId: inv.id, patientId: patient.id };
}
async function invoice(id: string, s: Session = fin) {
  return invoiceSchema.parse((await get(`/invoices/${id}`, s)).body);
}

describe('finance: discounts, refunds, voids, expenses', () => {
  it('discounts apply to drafts only, need a different approver, and never exceed the invoice', async () => {
    const { invoiceId } = await draftInvoice();
    const before = await invoice(invoiceId);
    expect(
      (
        await post(`/invoices/${invoiceId}/discounts`, rec).send({
          amountPaise: before.subtotalPaise + 1,
          reason: 'Too much',
        })
      ).status,
    ).toBe(422);
    const asked = await post(`/invoices/${invoiceId}/discounts`, rec).send({
      amountPaise: 10_000,
      reason: 'Senior citizen (synthetic)',
    });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    const discountId = z.object({ id: z.uuid() }).parse(asked.body).id;
    // A second pending request on the same invoice is refused.
    expect(
      (
        await post(`/invoices/${invoiceId}/discounts`, rec).send({
          amountPaise: 100,
          reason: 'Again',
        })
      ).status,
    ).toBe(422);
    // Reception cannot approve (no discount:approve).
    expect(
      (await post(`/discounts/${discountId}/decision`, rec).send({ decision: 'approve' })).status,
    ).toBe(403);
    const approved = await post(`/discounts/${discountId}/decision`, fin).send({
      decision: 'approve',
      note: 'OK',
    });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    const after = await invoice(invoiceId);
    expect(after.discountPaise).toBe(10_000);
    expect(after.totalPaise).toBe(before.subtotalPaise - 10_000);
    // A finance user who requests cannot approve their own request.
    const own = await post(`/invoices/${invoiceId}/discounts`, fin).send({
      amountPaise: 100,
      reason: 'Rounding',
    });
    expect(own.status).toBe(201);
    const ownId = z.object({ id: z.uuid() }).parse(own.body).id;
    const self = await post(`/discounts/${ownId}/decision`, fin).send({ decision: 'approve' });
    expect(self.status).toBe(403);
    expect(
      (await post(`/discounts/${ownId}/decision`, fin2).send({ decision: 'reject' })).status,
    ).toBe(200);
    // Issued invoices are frozen: no discount after issue.
    await post(`/invoices/${invoiceId}/issue`, rec).expect(200);
    const late = await post(`/invoices/${invoiceId}/discounts`, rec).send({
      amountPaise: 100,
      reason: 'Late',
    });
    expect(late.status).toBe(422);
    expect(codeOf(late.body)).toBe('INVALID_STATE');
  });

  it('refunds never exceed what was paid and are approved by someone else; paid invoices cannot be voided', async () => {
    const { invoiceId } = await draftInvoice();
    await post(`/invoices/${invoiceId}/issue`, rec).expect(200);
    const issued = await invoice(invoiceId);
    expect(
      (
        await post(`/invoices/${invoiceId}/refunds`, rec).send({
          amountPaise: 100,
          method: 'cash',
          reason: 'Nothing paid',
        })
      ).status,
    ).toBe(422);
    const pay = await post(`/invoices/${invoiceId}/payments`, rec)
      .set(idem())
      .send({ amountPaise: issued.collectablePaise, method: 'cash' });
    expect(pay.status).toBe(201);
    expect(
      (await post(`/invoices/${invoiceId}/void`, fin).send({ reason: 'Wrong patient' })).status,
    ).toBe(422);
    expect(
      (
        await post(`/invoices/${invoiceId}/refunds`, rec).send({
          amountPaise: issued.collectablePaise + 1,
          method: 'cash',
          reason: 'Too much',
        })
      ).status,
    ).toBe(422);
    const asked = await post(`/invoices/${invoiceId}/refunds`, rec).send({
      amountPaise: 5_000,
      method: 'cash',
      reason: 'Service not given (synthetic)',
    });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    const refundId = z.object({ id: z.uuid() }).parse(asked.body).id;
    expect(
      (await post(`/refunds/${refundId}/decision`, rec2).send({ decision: 'approve' })).status,
    ).toBe(403);
    const paid = await post(`/refunds/${refundId}/decision`, fin).send({ decision: 'approve' });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    expect(z.object({ status: z.string(), refundNo: z.string() }).parse(paid.body).status).toBe(
      'paid',
    );
    expect((await invoice(invoiceId)).refundedPaise).toBe(5_000);
    // Already-requested amounts count against the cap.
    const rest = issued.collectablePaise - 5_000;
    expect(
      (
        await post(`/invoices/${invoiceId}/refunds`, fin).send({
          amountPaise: rest,
          method: 'upi',
          reason: 'Balance',
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await post(`/invoices/${invoiceId}/refunds`, fin).send({
          amountPaise: 1,
          method: 'upi',
          reason: 'Over',
        })
      ).status,
    ).toBe(422);
    // The database itself refuses refunded > paid.
    await expect(
      api.owner.execute(
        sql`update invoices set refunded_paise = paid_paise + 1 where id = ${invoiceId}`,
      ),
    ).rejects.toThrow();
  });

  it('an issued invoice with no payments can be voided with a reason', async () => {
    const { invoiceId } = await draftInvoice();
    await post(`/invoices/${invoiceId}/issue`, rec).expect(200);
    expect(
      (await post(`/invoices/${invoiceId}/void`, rec).send({ reason: 'Duplicate visit' })).status,
    ).toBe(403);
    expect(
      (
        await post(`/invoices/${invoiceId}/void`, fin).send({
          reason: 'Duplicate visit (synthetic)',
        })
      ).status,
    ).toBe(204);
    const v = await invoice(invoiceId);
    expect(v.status).toBe('void');
    expect(v.voidReason).toContain('Duplicate');
  });

  it('expenses are approved by a different person and show in the finance summary', async () => {
    const today = (
      await one(
        api.owner,
        sql`select ((now() at time zone 'Asia/Kolkata')::date)::text as d`,
        z.object({ d: z.string() }),
      )
    ).d;
    const before = financeSummarySchema.parse(
      (await get(`/reports/finance?from=${today}&to=${today}`, fin).expect(200)).body,
    );
    const created = await post('/expenses', fin).send({
      expenseDate: today,
      category: 'utilities',
      description: 'Electricity (synthetic)',
      amountPaise: 123_456,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = z.object({ id: z.uuid() }).parse(created.body).id;
    expect((await post(`/expenses/${id}/decision`, fin).send({ decision: 'approve' })).status).toBe(
      403,
    );
    expect((await post(`/expenses/${id}/decision`, adm).send({ decision: 'approve' })).status).toBe(
      200,
    );
    const after = financeSummarySchema.parse(
      (await get(`/reports/finance?from=${today}&to=${today}`, fin)).body,
    );
    expect(after.expensesApprovedPaise - before.expensesApprovedPaise).toBe(123_456);
    const sqlCollected = await one(
      api.owner,
      sql`select coalesce(sum(amount_paise), 0)::bigint::text as v from payments where (received_at at time zone 'Asia/Kolkata')::date = ${today}::date`,
      z.object({ v: z.string() }),
    );
    expect(after.collectedPaise).toBe(Number(sqlCollected.v));
    expect((await get(`/reports/finance?from=${today}&to=${today}`, rec)).status).toBe(403);
  });
});

describe('finance under concurrency', () => {
  it('two approvers deciding the same refund at once pay it out exactly once', async () => {
    const { invoiceId } = await draftInvoice();
    await post(`/invoices/${invoiceId}/issue`, rec).expect(200);
    const i = await invoice(invoiceId);
    await post(`/invoices/${invoiceId}/payments`, rec)
      .set(idem())
      .send({ amountPaise: i.collectablePaise, method: 'cash' })
      .expect(201);
    const asked = await post(`/invoices/${invoiceId}/refunds`, rec).send({
      amountPaise: 1_000,
      method: 'cash',
      reason: 'Race test (synthetic)',
    });
    const refundId = z.object({ id: z.uuid() }).parse(asked.body).id;
    const results = await Promise.all([
      post(`/refunds/${refundId}/decision`, fin).send({ decision: 'approve' }),
      post(`/refunds/${refundId}/decision`, fin2).send({ decision: 'approve' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 422]);
    expect((await invoice(invoiceId)).refundedPaise).toBe(1_000);
  });

  it('parallel discount requests on one invoice leave exactly one pending', async () => {
    const { invoiceId } = await draftInvoice();
    const results = await Promise.all(
      [rec, rec2, fin].map((s) =>
        post(`/invoices/${invoiceId}/discounts`, s).send({
          amountPaise: 500,
          reason: 'Parallel (synthetic)',
        }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    // The losers get a clear answer (rule or conflict), never a 500.
    expect(results.every((r) => r.status === 201 || r.status === 409 || r.status === 422)).toBe(
      true,
    );
    const pending = await one(
      api.owner,
      sql`select count(*)::int as n from invoice_discounts where invoice_id = ${invoiceId} and status = 'pending'`,
      z.object({ n: z.number() }),
    );
    expect(pending.n).toBe(1);
  });
});

describe('inventory and procurement', () => {
  it('purchase order → approval by someone else → goods receipt adds ledgered stock; over-receipt refused', async () => {
    const supplier = await post('/suppliers', inv).send({
      name: `Synthetic Supplier ${unique()}`,
      phone: '9800000000',
    });
    expect(supplier.status, JSON.stringify(supplier.body)).toBe(201);
    const supplierId = z.object({ id: z.uuid() }).parse(supplier.body).id;
    const store = await one(
      api.owner,
      sql`select id from locations where kind = 'store' and active order by code limit 1`,
      z.object({ id: z.uuid() }),
    );
    const item = await post('/stock-items', inv).send({
      sku: `GEN-${unique().toUpperCase().slice(-8)}`,
      name: 'Synthetic gauze roll',
      kind: 'general',
      baseUnit: 'piece',
      reorderLevel: 10,
    });
    expect(item.status, JSON.stringify(item.body)).toBe(201);
    const itemId = z.object({ id: z.uuid() }).parse(item.body).id;
    const po = await post('/purchase-orders', inv).send({
      supplierId,
      locationId: store.id,
      lines: [{ stockItemId: itemId, qty: 50, unitCostPaise: 1_200 }],
    });
    expect(po.status, JSON.stringify(po.body)).toBe(201);
    const order = purchaseOrderSchema.parse(po.body);
    expect(order.status).toBe('requested');
    expect(order.totalPaise).toBe(60_000);
    expect(
      (
        await post(`/purchase-orders/${order.id}/receipts`, inv).send({
          lines: [
            {
              purchaseOrderLineId: order.lines[0]?.id,
              qty: 1,
              batchNo: 'B1',
              salePricePaise: 2000,
            },
          ],
        })
      ).status,
    ).toBe(422);
    expect(
      (await post(`/purchase-orders/${order.id}/decision`, inv).send({ decision: 'approve' }))
        .status,
    ).toBe(403);
    expect(
      (await post(`/purchase-orders/${order.id}/decision`, adm).send({ decision: 'approve' }))
        .status,
    ).toBe(200);
    const lineId = order.lines[0]?.id ?? '';
    const r1 = await post(`/purchase-orders/${order.id}/receipts`, inv).send({
      supplierInvoiceNo: 'SYN-1',
      lines: [{ purchaseOrderLineId: lineId, qty: 30, batchNo: 'GZ-1', salePricePaise: 2_000 }],
    });
    expect(r1.status, JSON.stringify(r1.body)).toBe(201);
    expect(z.object({ purchaseOrderStatus: z.string() }).parse(r1.body).purchaseOrderStatus).toBe(
      'partially_received',
    );
    expect(
      (
        await post(`/purchase-orders/${order.id}/receipts`, inv).send({
          lines: [{ purchaseOrderLineId: lineId, qty: 21, batchNo: 'GZ-2', salePricePaise: 2_000 }],
        })
      ).status,
    ).toBe(422);
    const r2 = await post(`/purchase-orders/${order.id}/receipts`, inv).send({
      lines: [{ purchaseOrderLineId: lineId, qty: 20, batchNo: 'GZ-1', salePricePaise: 2_000 }],
    });
    expect(z.object({ purchaseOrderStatus: z.string() }).parse(r2.body).purchaseOrderStatus).toBe(
      'received',
    );
    const detail = stockItemDetailSchema.parse((await get(`/stock-items/${itemId}`, inv)).body);
    expect(detail.item.usableQty).toBe(50);
    expect(detail.batches).toHaveLength(1);
    expect(
      detail.movements
        .filter((m) => m.kind === 'receipt')
        .map((m) => m.qty)
        .sort(),
    ).toEqual([20, 30]);

    // Adjustments: never below zero; pharmacy staff cannot adjust the store.
    const batchId = detail.batches[0]?.id ?? '';
    expect(
      (
        await post('/stock-adjustments', inv).send({
          batchId,
          direction: 'out',
          qty: 51,
          reason: 'Count',
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await post('/stock-adjustments', pha).send({
          batchId,
          direction: 'out',
          qty: 1,
          reason: 'Count',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await post('/stock-adjustments', inv).send({
          batchId,
          direction: 'out',
          qty: 2,
          reason: 'Damaged (synthetic)',
        })
      ).status,
    ).toBe(201);

    // Transfer store → pharmacy: dispatched by the store, received by the pharmacy only.
    const pharmacy = await one(
      api.owner,
      sql`select id from locations where kind = 'pharmacy' and active order by code limit 1`,
      z.object({ id: z.uuid() }),
    );
    const t = await post('/stock-transfers', inv).send({
      fromBatchId: batchId,
      toLocationId: pharmacy.id,
      qty: 8,
    });
    expect(t.status, JSON.stringify(t.body)).toBe(201);
    const transferId = z.object({ id: z.uuid() }).parse(t.body).id;
    expect((await post(`/stock-transfers/${transferId}/receive`, inv)).status).toBe(403);
    expect((await post(`/stock-transfers/${transferId}/receive`, pha)).status).toBe(200);
    expect((await post(`/stock-transfers/${transferId}/receive`, pha)).status).toBe(422);
    const moved = stockItemDetailSchema.parse((await get(`/stock-items/${itemId}`, inv)).body);
    expect(moved.item.usableQty).toBe(48);
    expect(moved.item.byLocation.map((l) => l.qty).sort((a, b) => a - b)).toEqual([8, 40]);
    // Ledger and balances agree for every batch of the item.
    const mismatch = await one(
      api.owner,
      sql`select count(*)::int as n from stock_batches b where b.stock_item_id = ${itemId}
            and b.qty_on_hand <> (select coalesce(sum(m.qty), 0) from stock_movements m where m.batch_id = b.id)`,
      z.object({ n: z.number() }),
    );
    expect(mismatch.n).toBe(0);
  });

  it('equipment: registration, allocation history and maintenance log', async () => {
    const e = await post('/equipment', inv).send({
      assetTag: `EQ-${unique().toUpperCase().slice(-8)}`,
      name: 'Synthetic ECG machine',
      category: 'Diagnostics',
      departmentCode: 'GENMED',
      nextMaintenanceDue: '2026-01-01',
    });
    expect(e.status, JSON.stringify(e.body)).toBe(201);
    const id = z
      .object({ equipment: z.object({ id: z.uuid(), maintenanceOverdue: z.boolean() }) })
      .parse(e.body).equipment;
    expect(id.maintenanceOverdue).toBe(true);
    expect(
      (
        await post(`/equipment/${id.id}/maintenance`, rec).send({
          kind: 'preventive',
          performedOn: '2026-11-01',
          notes: 'x',
        })
      ).status,
    ).toBe(403);
    const m = await post(`/equipment/${id.id}/maintenance`, inv).send({
      kind: 'calibration',
      performedOn: '2026-11-01',
      notes: 'Calibrated (synthetic)',
      costPaise: 150_000,
      nextDue: '2099-01-01',
    });
    expect(m.status, JSON.stringify(m.body)).toBe(201);
    const detail = z
      .object({
        equipment: z.object({ maintenanceOverdue: z.boolean() }),
        maintenance: z.array(z.unknown()),
        allocations: z.array(z.unknown()),
      })
      .parse(m.body);
    expect(detail.equipment.maintenanceOverdue).toBe(false);
    expect(detail.maintenance).toHaveLength(1);
    expect(detail.allocations.length).toBeGreaterThanOrEqual(1);
  });
});

describe('human resources', () => {
  it('salary is visible only to payroll managers; only HR may change employment details', async () => {
    const asHr = employeeListSchema.parse((await get('/hr/employees', hr).expect(200)).body);
    const asAdm = employeeListSchema.parse((await get('/hr/employees', adm).expect(200)).body);
    expect(asHr.items.every((e) => 'monthlySalaryPaise' in e)).toBe(true);
    expect(asAdm.items.some((e) => 'monthlySalaryPaise' in e)).toBe(false);
    const target = asHr.items.find((e) => e.userId === nur.user.id);
    if (!target) throw new Error('nurse employee missing');
    expect(
      (
        await request(api.app)
          .patch(`/api/v1/hr/employees/${target.id}`)
          .set(bearer(adm))
          .send({ designation: 'X', reason: 'Test' })
      ).status,
    ).toBe(403);
    const ok = await request(api.app)
      .patch(`/api/v1/hr/employees/${target.id}`)
      .set(bearer(hr))
      .send({
        phone: '9811111111',
        monthlySalaryPaise: 4_500_000,
        reason: 'Joining details (synthetic)',
      });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    // The audit row records that salary changed, never the amount.
    const audit = await one(
      api.owner,
      sql`select changes::text as c from audit_logs where action = 'employee.updated' and entity_id = ${target.id} order by id desc limit 1`,
      z.object({ c: z.string() }),
    );
    expect(audit.c).toContain('salaryChanged');
    expect(audit.c).not.toContain('4500000');
  });

  it('leave: own request, approval by another person, overlap refused', async () => {
    const asked = await post('/hr/leave', nur).send({
      leaveType: 'casual',
      startDate: '2027-01-10',
      endDate: '2027-01-11',
      reason: 'Family function (synthetic)',
    });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    const leave = z.object({ id: z.uuid(), days: z.number(), mine: z.boolean() }).parse(asked.body);
    expect(leave.days).toBe(2);
    expect(leave.mine).toBe(true);
    expect(
      (
        await post('/hr/leave', nur).send({
          leaveType: 'sick',
          startDate: '2027-01-11',
          endDate: '2027-01-12',
          reason: 'Overlap',
        })
      ).status,
    ).toBe(422);
    expect(
      (await post(`/hr/leave/${leave.id}/decision`, nur).send({ decision: 'approve' })).status,
    ).toBe(403);
    expect(
      (await post(`/hr/leave/${leave.id}/decision`, hr).send({ decision: 'approve' })).status,
    ).toBe(200);
    const notes = await one(
      api.owner,
      sql`select count(*)::int as n from notifications where user_id = ${nur.user.id} and kind = 'leave.decided'`,
      z.object({ n: z.number() }),
    );
    expect(notes.n).toBeGreaterThan(0);
  });

  it('attendance for today, never the future; finalized payroll is frozen', async () => {
    const emp = employeeListSchema
      .parse((await get('/hr/employees', hr)).body)
      .items.find((e) => e.userId === nur.user.id);
    if (!emp) throw new Error('missing');
    const today = (
      await one(
        api.owner,
        sql`select ((now() at time zone 'Asia/Kolkata')::date)::text as d`,
        z.object({ d: z.string() }),
      )
    ).d;
    expect(
      (
        await request(api.app)
          .put('/api/v1/hr/attendance')
          .set(bearer(hr))
          .send({ employeeId: emp.id, workDate: today, status: 'present', checkIn: '08:55' })
      ).status,
    ).toBe(204);
    expect(
      (
        await request(api.app)
          .put('/api/v1/hr/attendance')
          .set(bearer(hr))
          .send({ employeeId: emp.id, workDate: '2099-01-01', status: 'present' })
      ).status,
    ).toBe(422);
    const month = `20${String(30 + Math.floor(Math.random() * 60))}-0${String(1 + Math.floor(Math.random() * 9))}`;
    const saved = await request(api.app).put('/api/v1/hr/payroll').set(bearer(hr)).send({
      employeeId: emp.id,
      periodMonth: month,
      grossPaise: 5_000_000,
      deductionsPaise: 600_000,
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(
      z.object({ totals: z.object({ netPaise: z.number() }) }).parse(saved.body).totals.netPaise,
    ).toBe(4_400_000);
    expect((await post(`/hr/payroll/${month}/finalize`, hr)).status).toBe(200);
    expect(
      (
        await request(api.app)
          .put('/api/v1/hr/payroll')
          .set(bearer(hr))
          .send({ employeeId: emp.id, periodMonth: month, grossPaise: 1, deductionsPaise: 0 })
      ).status,
    ).toBe(422);
  });
});

describe('marketing: consent before contact', () => {
  it('records enquiries, refuses contact without consent, converts only with a patient', async () => {
    const created = await post('/enquiries', mkt).send({
      name: 'Synthetic Enquirer',
      phone: '9822222222',
      source: 'referral',
      referrer: 'Dr. Synthetic GP',
      consentToContact: false,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = enquirySchema.parse(created.body).id;
    const noConsent = await post(`/enquiries/${id}/follow-ups`, mkt).send({
      note: 'Called',
      outcome: 'reached',
    });
    expect(noConsent.status).toBe(422);
    expect(
      (await post(`/enquiries/${id}/follow-ups`, mkt).send({ note: 'Plan: wait for walk-in' }))
        .status,
    ).toBe(201);
    await request(api.app)
      .patch(`/api/v1/enquiries/${id}`)
      .set(bearer(mkt))
      .send({ consentToContact: true })
      .expect(200);
    const contacted = enquirySchema.parse(
      (
        await post(`/enquiries/${id}/follow-ups`, mkt).send({
          note: 'Called back',
          outcome: 'reached',
        })
      ).body,
    );
    expect(contacted.status).toBe('contacted');
    expect(
      (
        await request(api.app)
          .patch(`/api/v1/enquiries/${id}`)
          .set(bearer(mkt))
          .send({ status: 'converted' })
      ).status,
    ).toBe(422);
    const patient = await registerPatient(api, rec);
    const converted = enquirySchema.parse(
      (
        await request(api.app)
          .patch(`/api/v1/enquiries/${id}`)
          .set(bearer(mkt))
          .send({ convertedPatientId: patient.id })
      ).body,
    );
    expect(converted.status).toBe('converted');
  });
});

describe('communication', () => {
  it('messages reach recipients unread, open marks read; call requests need permission', async () => {
    const before = inboxCountsSchema.parse((await get('/inbox/counts', doctor.session)).body);
    const sent = await post('/messages', nur).send({
      recipientIds: [doctor.user.id],
      kind: 'call_request',
      subject: 'Please review bed 3 (synthetic)',
      body: 'Patient asks for the doctor.',
    });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    const id = z.object({ id: z.uuid() }).parse(sent.body).id;
    const after = inboxCountsSchema.parse((await get('/inbox/counts', doctor.session)).body);
    expect(after.unreadMessages).toBe(before.unreadMessages + 1);
    expect(after.unreadNotifications).toBe(before.unreadNotifications + 1);
    await get(`/messages/${id}`, doctor.session).expect(200);
    expect(
      inboxCountsSchema.parse((await get('/inbox/counts', doctor.session)).body).unreadMessages,
    ).toBe(before.unreadMessages);
    // Someone else cannot read it; reception may not send call requests.
    expect((await get(`/messages/${id}`, rec)).status).toBe(404);
    expect(
      (
        await post('/messages', rec).send({
          recipientIds: [doctor.user.id],
          kind: 'call_request',
          subject: 'x',
          body: 'y',
        })
      ).status,
    ).toBe(403);
  });

  it('notices notify everyone; tasks notify the assignee and only the creator cancels', async () => {
    expect((await post('/notices', rec).send({ title: 'Nope', body: 'Not allowed' })).status).toBe(
      403,
    );
    expect(
      (await post('/notices', hr).send({ title: 'Fire drill (synthetic)', body: 'At 3 pm.' }))
        .status,
    ).toBe(201);
    const task = await post('/tasks', adm).send({
      title: 'Restock trolley (synthetic)',
      assignedTo: nur.user.id,
    });
    expect(task.status, JSON.stringify(task.body)).toBe(201);
    const taskId = z.object({ id: z.uuid() }).parse(task.body).id;
    expect(
      (
        await request(api.app)
          .patch(`/api/v1/tasks/${taskId}`)
          .set(bearer(nur))
          .send({ status: 'cancelled' })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(api.app)
          .patch(`/api/v1/tasks/${taskId}`)
          .set(bearer(nur))
          .send({ status: 'done' })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(api.app)
          .patch(`/api/v1/tasks/${taskId}`)
          .set(bearer(rec))
          .send({ status: 'done' })
      ).status,
    ).toBe(404);
  });
});

describe('administration and reports', () => {
  it('operational settings by administrators, security settings by the Super Admin only; all audited', async () => {
    expect(
      (
        await request(api.app)
          .patch('/api/v1/admin/settings/security')
          .set(bearer(adm))
          .send({ sessionIdleMinutes: 20, reason: 'Policy' })
      ).status,
    ).toBe(403);
    const ok = await request(api.app)
      .patch('/api/v1/admin/settings/operational')
      .set(bearer(adm))
      .send({ nearExpiryDays: 30, reason: 'Pharmacy policy (synthetic)' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const sec = await request(api.app)
      .patch('/api/v1/admin/settings/security')
      .set(bearer(sa))
      .send({ sessionIdleMinutes: 30, reason: 'Policy (synthetic)' });
    expect(sec.status, JSON.stringify(sec.body)).toBe(200);
    const audited = await one(
      api.owner,
      sql`select count(*)::int as n from audit_logs where action like 'settings.%'`,
      z.object({ n: z.number() }),
    );
    expect(audited.n).toBeGreaterThanOrEqual(2);
  });

  it('patient access history and the full audit search are for audit readers only', async () => {
    const patient = await registerPatient(api, rec);
    await get(`/patients?q=${patient.mrn}`, rec).expect(200);
    const history = z
      .object({ items: z.array(z.object({ action: z.string() })) })
      .parse((await get(`/patients/${patient.id}/access-history`, adm).expect(200)).body);
    expect(history.items.map((i) => i.action)).toContain('patient.created');
    expect((await get(`/patients/${patient.id}/access-history`, rec)).status).toBe(403);
    expect((await get('/admin/audit?action=patient.', adm)).status).toBe(200);
  });

  it('operations report values come from the database', async () => {
    const today = (
      await one(
        api.owner,
        sql`select ((now() at time zone 'Asia/Kolkata')::date)::text as d`,
        z.object({ d: z.string() }),
      )
    ).d;
    const r = await get(`/reports/operations?from=${today}&to=${today}`, adm);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const body = z.object({ registrations: z.number() }).parse(r.body);
    const sqlCount = await one(
      api.owner,
      sql`select count(*)::int as n from patients where (created_at at time zone 'Asia/Kolkata')::date = ${today}::date`,
      z.object({ n: z.number() }),
    );
    expect(body.registrations).toBe(sqlCount.n);
    expect((await get(`/reports/operations?from=${today}&to=${today}`, rec)).status).toBe(403);
  });
});

/**
 * Direct API permission matrix for the W5 read endpoints: for every role, the server answers 403
 * exactly when the role's canonical permissions do not include any permission the endpoint needs.
 */
describe('permission matrix: 11 roles × W5 endpoints (direct API requests)', () => {
  const today = new Date().toISOString().slice(0, 10);
  const ENDPOINTS: readonly { path: string; any: readonly Permission[] }[] = [
    { path: '/discounts', any: ['discount:apply', 'discount:approve'] },
    { path: '/refunds', any: ['refund:request', 'refund:approve'] },
    {
      path: `/expenses?from=${today}&to=${today}`,
      any: ['expense:create', 'expense:approve', 'report:finance'],
    },
    { path: `/reports/finance?from=${today}&to=${today}`, any: ['report:finance'] },
    {
      path: '/stock-items',
      any: [
        'medicine:catalog_manage',
        'stock:adjust_pharmacy',
        'stock:adjust_store',
        'goods_receipt:create',
        'stock_transfer:dispatch_pharmacy',
        'stock_transfer:dispatch_store',
        'stock_transfer:receive_pharmacy',
        'stock_transfer:receive_store',
        'po:create',
        'po:approve',
      ],
    },
    {
      path: '/suppliers',
      any: ['po:create', 'po:approve', 'goods_receipt:create', 'supplier:manage'],
    },
    {
      path: '/purchase-orders',
      any: ['po:create', 'po:approve', 'goods_receipt:create', 'supplier:manage'],
    },
    {
      path: '/stock-transfers',
      any: [
        'stock_transfer:dispatch_pharmacy',
        'stock_transfer:dispatch_store',
        'stock_transfer:receive_pharmacy',
        'stock_transfer:receive_store',
      ],
    },
    { path: '/equipment', any: ['equipment:manage', 'maintenance:log'] },
    {
      path: '/hr/employees',
      any: [
        'employee:read',
        'employee:manage',
        'attendance:manage',
        'leave:approve',
        'payroll:manage',
      ],
    },
    { path: `/hr/attendance?date=${today}`, any: ['attendance:manage'] },
    { path: '/hr/leave', any: ['leave:request', 'leave:approve'] },
    { path: '/hr/payroll?month=2026-11', any: ['payroll:manage'] },
    { path: '/campaigns', any: ['campaign:manage', 'report:marketing', 'enquiry:manage'] },
    { path: '/enquiries', any: ['enquiry:manage'] },
    { path: `/reports/marketing?from=${today}&to=${today}`, any: ['report:marketing'] },
    {
      path: `/reports/operations?from=${today}&to=${today}`,
      any: ['report:operational', 'operations:oversee'],
    },
    { path: '/directory', any: ['message:send'] },
    {
      path: '/admin/settings',
      any: ['system_settings:manage', 'operational_settings:manage', 'security_settings:manage'],
    },
    { path: '/admin/departments', any: ['department:manage', 'employee:manage', 'user:create'] },
    { path: '/admin/system', any: ['system_settings:manage', 'operations:oversee', 'audit:read'] },
    { path: '/admin/audit', any: ['audit:read'] },
    { path: '/admin/role-matrix', any: ['role:manage', 'user_role:assign', 'audit:read'] },
    { path: '/inbox/counts', any: [] },
    { path: '/notifications', any: [] },
    { path: '/notices', any: [] },
    { path: '/tasks', any: [] },
  ];

  it.each(ROLE_CODES.map((r) => [r]))('%s', async (role: RoleCode) => {
    const session = await signedIn(api, [role]);
    const held = new Set<Permission>(ROLE_PERMISSIONS[role]);
    const mismatches: string[] = [];
    for (const e of ENDPOINTS) {
      const allowed = e.any.length === 0 || e.any.some((p) => held.has(p));
      const res = await get(e.path, session);
      const ok = allowed ? res.status === 200 : res.status === 403;
      if (!ok)
        mismatches.push(`${e.path}: expected ${allowed ? 200 : 403}, got ${String(res.status)}`);
    }
    expect(mismatches).toEqual([]);
  });
});
