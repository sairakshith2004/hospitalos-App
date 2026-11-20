import type { FinanceSummary } from '@hospitalos/contracts';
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
import { nextDocumentNumber } from '../billing/billing.core';
import { notFound } from '../shared/access';
import {
  assertDifferentPerson,
  invalidState,
  notify,
  notifyHolders,
  staffName,
  unprocessable,
} from '../shared/ops';

const discountRow = z.object({
  id: z.uuid(),
  invoice_id: z.uuid(),
  invoice_no: z.string().nullable(),
  patient_name: z.string(),
  amount_paise: bigintNumber,
  reason: z.string(),
  status: z.enum(['pending', 'approved', 'rejected']),
  requested_by: z.string(),
  requested_at: timestamptz,
  decided_by: z.string().nullable(),
  decided_at: nullableTimestamptz,
  decision_note: z.string().nullable(),
});
const refundRow = discountRow.omit({ status: true }).extend({
  refund_no: z.string().nullable(),
  method: z.string(),
  status: z.enum(['requested', 'paid', 'rejected']),
});
const expenseRow = z.object({
  id: z.uuid(),
  expense_date: dateText,
  category: z.enum([
    'utilities',
    'maintenance',
    'supplies',
    'salaries',
    'rent',
    'equipment',
    'services',
    'other',
  ]),
  description: z.string(),
  vendor: z.string().nullable(),
  amount_paise: bigintNumber,
  status: z.enum(['submitted', 'approved', 'rejected']),
  submitted_by: z.string(),
  submitted_at: timestamptz,
  decided_by: z.string().nullable(),
  decision_note: z.string().nullable(),
});

const DISCOUNT_SELECT = sql`select d.id, d.invoice_id, i.invoice_no, p.first_name || ' ' || p.last_name as patient_name, d.amount_paise, d.reason, d.status,
    ${staffName(sql`d.requested_by`)} as requested_by, d.requested_at, ${staffName(sql`d.decided_by`)} as decided_by, d.decided_at, d.decision_note
  from invoice_discounts d join invoices i on i.id = d.invoice_id join patients p on p.id = i.patient_id`;
const REFUND_SELECT = sql`select r.id, r.refund_no, r.invoice_id, i.invoice_no, p.first_name || ' ' || p.last_name as patient_name, r.amount_paise, r.method, r.reason, r.status,
    ${staffName(sql`r.requested_by`)} as requested_by, r.requested_at, ${staffName(sql`r.decided_by`)} as decided_by, r.decided_at, r.decision_note
  from refunds r join invoices i on i.id = r.invoice_id join patients p on p.id = i.patient_id`;
const EXPENSE_SELECT = sql`select x.id, x.expense_date::text as expense_date, x.category, x.description, x.vendor, x.amount_paise, x.status,
    ${staffName(sql`x.submitted_by`)} as submitted_by, x.submitted_at, ${staffName(sql`x.decided_by`)} as decided_by, x.decision_note
  from expenses x`;

const toDiscount = (r: z.infer<typeof discountRow>) => ({
  id: r.id,
  invoiceId: r.invoice_id,
  invoiceNo: r.invoice_no,
  patientName: r.patient_name,
  amountPaise: r.amount_paise,
  reason: r.reason,
  status: r.status,
  requestedBy: r.requested_by,
  requestedAt: r.requested_at,
  decidedBy: r.decided_by,
  decidedAt: r.decided_at,
  decisionNote: r.decision_note,
});
const toRefund = (r: z.infer<typeof refundRow>) => ({
  ...toDiscount({ ...r, status: 'pending' }),
  refundNo: r.refund_no,
  method: r.method,
  status: r.status,
});
const toExpense = (r: z.infer<typeof expenseRow>) => ({
  id: r.id,
  expenseDate: r.expense_date,
  category: r.category,
  description: r.description,
  vendor: r.vendor,
  amountPaise: r.amount_paise,
  status: r.status,
  submittedBy: r.submitted_by,
  submittedAt: r.submitted_at,
  decidedBy: r.decided_by,
  decisionNote: r.decision_note,
});

type Decision = 'approve' | 'reject';

/**
 * Finance operations (W5). Issued invoices stay frozen (database trigger): discounts apply to
 * drafts; after issue, money flows only through payments, refunds and correction credits.
 */
export function createFinanceService(db: Db) {
  return {
    async discounts(status?: string) {
      const rows = await many(
        db,
        sql`${DISCOUNT_SELECT} where (${status ?? null}::text is null or d.status = ${status ?? null}) order by d.requested_at desc limit 200`,
        discountRow,
      );
      return rows.map(toDiscount);
    },

    async requestDiscount(
      actor: AuthContext,
      invoiceId: string,
      amountPaise: number,
      reason: string,
      meta: RequestMeta,
    ) {
      const id = await transaction(db, async (tx) => {
        const i = await maybeOne(
          tx,
          sql`select status, subtotal_paise, discount_paise, patient_id from invoices where id = ${invoiceId} for update`,
          z.object({
            status: z.string(),
            subtotal_paise: bigintNumber,
            discount_paise: bigintNumber,
            patient_id: z.uuid(),
          }),
        );
        if (!i) throw notFound();
        if (i.status !== 'draft')
          throw invalidState('Discounts apply to draft invoices only. After issue, use a refund.');
        if (amountPaise > i.subtotal_paise - i.discount_paise)
          throw unprocessable('The discount is larger than the invoice.');
        const pending = await maybeOne(
          tx,
          sql`select id from invoice_discounts where invoice_id = ${invoiceId} and status = 'pending'`,
          z.object({ id: z.uuid() }),
        );
        if (pending)
          throw invalidState('A discount for this invoice is already waiting for approval.');
        const row = await one(
          tx,
          sql`insert into invoice_discounts (invoice_id, amount_paise, reason, requested_by) values (${invoiceId}, ${amountPaise}, ${reason}, ${actor.userId}) returning id`,
          z.object({ id: z.uuid() }),
        );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'discount.requested',
          entityType: 'invoice',
          entityId: invoiceId,
          patientId: i.patient_id,
          changes: { amountPaise },
          reason,
        });
        await notifyHolders(
          tx,
          'discount:approve',
          'discount.requested',
          'A discount is waiting for approval',
          `/finance/approvals`,
          actor.userId,
        );
        return row.id;
      });
      return toDiscount(await one(db, sql`${DISCOUNT_SELECT} where d.id = ${id}`, discountRow));
    },

    async decideDiscount(
      actor: AuthContext,
      id: string,
      decision: Decision,
      note: string | undefined,
      meta: RequestMeta,
    ) {
      await transaction(db, async (tx) => {
        const d = await maybeOne(
          tx,
          sql`select d.status, d.requested_by, d.amount_paise, d.invoice_id, i.status as invoice_status, i.subtotal_paise, i.discount_paise, i.patient_id
                from invoice_discounts d join invoices i on i.id = d.invoice_id where d.id = ${id} for update of d, i`,
          z.object({
            status: z.string(),
            requested_by: z.uuid(),
            amount_paise: bigintNumber,
            invoice_id: z.uuid(),
            invoice_status: z.string(),
            subtotal_paise: bigintNumber,
            discount_paise: bigintNumber,
            patient_id: z.uuid(),
          }),
        );
        if (!d) throw notFound();
        if (d.status !== 'pending') throw invalidState('This discount has already been decided.');
        assertDifferentPerson(d.requested_by, actor.userId, 'a discount');
        if (decision === 'approve') {
          if (d.invoice_status !== 'draft')
            throw invalidState(
              'The invoice was issued meanwhile; a discount can no longer be applied.',
            );
          if (d.discount_paise + d.amount_paise > d.subtotal_paise)
            throw unprocessable('The discount is larger than the invoice.');
          await run(
            tx,
            sql`update invoices set discount_paise = discount_paise + ${d.amount_paise},
                       total_paise = subtotal_paise - (discount_paise + ${d.amount_paise}) + tax_paise, version = version + 1
                 where id = ${d.invoice_id}`,
          );
        }
        await run(
          tx,
          sql`update invoice_discounts set status = ${decision === 'approve' ? 'approved' : 'rejected'}, decided_by = ${actor.userId},
                     decided_at = now(), decision_note = ${note ?? null} where id = ${id}`,
        );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: decision === 'approve' ? 'discount.approved' : 'discount.rejected',
          entityType: 'invoice',
          entityId: d.invoice_id,
          patientId: d.patient_id,
          changes: { discountId: id, amountPaise: d.amount_paise },
          reason: note ?? null,
        });
        await notify(
          tx,
          d.requested_by,
          'discount.decided',
          `Discount ${decision === 'approve' ? 'approved' : 'rejected'}`,
          `/billing/invoices/${d.invoice_id}`,
        );
      });
      return toDiscount(await one(db, sql`${DISCOUNT_SELECT} where d.id = ${id}`, discountRow));
    },

    async refunds(status?: string) {
      const rows = await many(
        db,
        sql`${REFUND_SELECT} where (${status ?? null}::text is null or r.status = ${status ?? null}) order by r.requested_at desc limit 200`,
        refundRow,
      );
      return rows.map(toRefund);
    },

    async requestRefund(
      actor: AuthContext,
      invoiceId: string,
      input: { amountPaise: number; method: string; reason: string },
      meta: RequestMeta,
    ) {
      const id = await transaction(db, async (tx) => {
        const i = await maybeOne(
          tx,
          sql`select status, paid_paise, refunded_paise, patient_id,
                     coalesce((select sum(amount_paise) from refunds r where r.invoice_id = invoices.id and r.status = 'requested'), 0) as requested
                from invoices where id = ${invoiceId} for update`,
          z.object({
            status: z.string(),
            paid_paise: bigintNumber,
            refunded_paise: bigintNumber,
            patient_id: z.uuid(),
            requested: bigintNumber,
          }),
        );
        if (!i) throw notFound();
        if (i.paid_paise === 0) throw invalidState('Nothing has been paid on this invoice.');
        if (input.amountPaise > i.paid_paise - i.refunded_paise - i.requested)
          throw unprocessable(
            'The refund is more than what was paid (including refunds already requested).',
          );
        const row = await one(
          tx,
          sql`insert into refunds (invoice_id, amount_paise, method, reason, requested_by)
              values (${invoiceId}, ${input.amountPaise}, ${input.method}, ${input.reason}, ${actor.userId}) returning id`,
          z.object({ id: z.uuid() }),
        );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'refund.requested',
          entityType: 'invoice',
          entityId: invoiceId,
          patientId: i.patient_id,
          changes: { refundId: row.id, amountPaise: input.amountPaise, method: input.method },
          reason: input.reason,
        });
        await notifyHolders(
          tx,
          'refund:approve',
          'refund.requested',
          'A refund is waiting for approval',
          `/finance/approvals`,
          actor.userId,
        );
        return row.id;
      });
      return toRefund(await one(db, sql`${REFUND_SELECT} where r.id = ${id}`, refundRow));
    },

    async decideRefund(
      actor: AuthContext,
      id: string,
      decision: Decision,
      note: string | undefined,
      meta: RequestMeta,
    ) {
      await transaction(db, async (tx) => {
        const r = await maybeOne(
          tx,
          sql`select r.status, r.requested_by, r.amount_paise, r.invoice_id, i.paid_paise, i.refunded_paise, i.patient_id
                from refunds r join invoices i on i.id = r.invoice_id where r.id = ${id} for update of r, i`,
          z.object({
            status: z.string(),
            requested_by: z.uuid(),
            amount_paise: bigintNumber,
            invoice_id: z.uuid(),
            paid_paise: bigintNumber,
            refunded_paise: bigintNumber,
            patient_id: z.uuid(),
          }),
        );
        if (!r) throw notFound();
        if (r.status !== 'requested') throw invalidState('This refund has already been decided.');
        assertDifferentPerson(r.requested_by, actor.userId, 'a refund');
        let refundNo: string | null = null;
        if (decision === 'approve') {
          if (r.refunded_paise + r.amount_paise > r.paid_paise)
            throw unprocessable('The refund is more than what was paid.');
          refundNo = await nextDocumentNumber(tx, 'refund');
          await run(
            tx,
            sql`update invoices set refunded_paise = refunded_paise + ${r.amount_paise}, version = version + 1 where id = ${r.invoice_id}`,
          );
        }
        await run(
          tx,
          sql`update refunds set status = ${decision === 'approve' ? 'paid' : 'rejected'}, refund_no = ${refundNo}, decided_by = ${actor.userId},
                     decided_at = now(), decision_note = ${note ?? null} where id = ${id}`,
        );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: decision === 'approve' ? 'refund.paid' : 'refund.rejected',
          entityType: 'invoice',
          entityId: r.invoice_id,
          patientId: r.patient_id,
          changes: { refundId: id, refundNo, amountPaise: r.amount_paise },
          reason: note ?? null,
        });
        await notify(
          tx,
          r.requested_by,
          'refund.decided',
          `Refund ${decision === 'approve' ? 'approved and paid' : 'rejected'}`,
          `/billing/invoices/${r.invoice_id}`,
        );
      });
      return toRefund(await one(db, sql`${REFUND_SELECT} where r.id = ${id}`, refundRow));
    },

    async voidInvoice(actor: AuthContext, invoiceId: string, reason: string, meta: RequestMeta) {
      await transaction(db, async (tx) => {
        const i = await maybeOne(
          tx,
          sql`select status, paid_paise, patient_id from invoices where id = ${invoiceId} for update`,
          z.object({ status: z.string(), paid_paise: bigintNumber, patient_id: z.uuid() }),
        );
        if (!i) throw notFound();
        if (i.status !== 'issued')
          throw invalidState('Only an issued invoice with no payments can be voided.');
        if (i.paid_paise > 0)
          throw invalidState(
            'Payments were taken on this invoice; refund them instead of voiding.',
          );
        await run(
          tx,
          sql`update invoices set status = 'void', void_reason = ${reason}, voided_by = ${actor.userId}, voided_at = now(), version = version + 1
               where id = ${invoiceId}`,
        );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'invoice.voided',
          entityType: 'invoice',
          entityId: invoiceId,
          patientId: i.patient_id,
          reason,
        });
      });
    },

    async decideCorrection(
      actor: AuthContext,
      id: string,
      decision: 'credit' | 'charge_stands',
      note: string | undefined,
      meta: RequestMeta,
    ) {
      return transaction(db, async (tx) => {
        const c = await maybeOne(
          tx,
          sql`select c.status, c.initiated_by, c.invoice_id, c.amount_paise, i.patient_id
                from billing_corrections c join invoices i on i.id = c.invoice_id where c.id = ${id} for update of c, i`,
          z.object({
            status: z.string(),
            initiated_by: z.uuid(),
            invoice_id: z.uuid(),
            amount_paise: bigintNumber,
            patient_id: z.uuid(),
          }),
        );
        if (!c) throw notFound();
        if (c.status !== 'open') throw invalidState('This correction has already been decided.');
        assertDifferentPerson(c.initiated_by, actor.userId, 'a correction');
        await run(
          tx,
          sql`update billing_corrections set status = ${decision === 'credit' ? 'resolved' : 'rejected'}, resolved_by = ${actor.userId},
                     resolved_at = now(), decision_note = ${note ?? null} where id = ${id}`,
        );
        // A credit can settle a partly paid invoice.
        const totals = await one(
          tx,
          sql`select i.total_paise, i.paid_paise, i.status,
                     coalesce((select sum(amount_paise) from billing_corrections x where x.invoice_id = i.id and x.status = 'resolved'), 0) as credited
                from invoices i where i.id = ${c.invoice_id}`,
          z.object({
            total_paise: bigintNumber,
            paid_paise: bigintNumber,
            status: z.string(),
            credited: bigintNumber,
          }),
        );
        if (
          totals.status === 'partially_paid' &&
          totals.paid_paise + totals.credited >= totals.total_paise
        ) {
          await run(
            tx,
            sql`update invoices set status = 'paid', version = version + 1 where id = ${c.invoice_id}`,
          );
        }
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: decision === 'credit' ? 'correction.credited' : 'correction.charge_stands',
          entityType: 'invoice',
          entityId: c.invoice_id,
          patientId: c.patient_id,
          changes: { correctionId: id, amountPaise: c.amount_paise },
          reason: note ?? null,
        });
        return {
          refundMayBeDue:
            decision === 'credit' && totals.paid_paise > totals.total_paise - totals.credited,
        };
      });
    },

    async expenses(from: string, to: string, status?: string) {
      const rows = await many(
        db,
        sql`${EXPENSE_SELECT} where x.expense_date between ${from}::date and ${to}::date
              and (${status ?? null}::text is null or x.status = ${status ?? null}) order by x.expense_date desc, x.submitted_at desc limit 500`,
        expenseRow,
      );
      return rows.map(toExpense);
    },

    async createExpense(
      actor: AuthContext,
      input: {
        expenseDate: string;
        category: string;
        description: string;
        vendor?: string | undefined;
        amountPaise: number;
      },
      meta: RequestMeta,
    ) {
      const id = await transaction(db, async (tx) => {
        const row = await one(
          tx,
          sql`insert into expenses (expense_date, category, description, vendor, amount_paise, submitted_by)
              values (${input.expenseDate}, ${input.category}, ${input.description}, ${input.vendor ?? null}, ${input.amountPaise}, ${actor.userId}) returning id`,
          z.object({ id: z.uuid() }),
        );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'expense.submitted',
          entityType: 'expense',
          entityId: row.id,
          changes: { amountPaise: input.amountPaise, category: input.category },
        });
        await notifyHolders(
          tx,
          'expense:approve',
          'expense.submitted',
          'An expense is waiting for approval',
          '/finance/expenses',
          actor.userId,
        );
        return row.id;
      });
      return toExpense(await one(db, sql`${EXPENSE_SELECT} where x.id = ${id}`, expenseRow));
    },

    async decideExpense(
      actor: AuthContext,
      id: string,
      decision: Decision,
      note: string | undefined,
      meta: RequestMeta,
    ) {
      await transaction(db, async (tx) => {
        const x = await maybeOne(
          tx,
          sql`select status, submitted_by, amount_paise from expenses where id = ${id} for update`,
          z.object({ status: z.string(), submitted_by: z.uuid(), amount_paise: bigintNumber }),
        );
        if (!x) throw notFound();
        if (x.status !== 'submitted') throw invalidState('This expense has already been decided.');
        assertDifferentPerson(x.submitted_by, actor.userId, 'an expense');
        await run(
          tx,
          sql`update expenses set status = ${decision === 'approve' ? 'approved' : 'rejected'}, decided_by = ${actor.userId}, decided_at = now(),
                     decision_note = ${note ?? null} where id = ${id}`,
        );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: decision === 'approve' ? 'expense.approved' : 'expense.rejected',
          entityType: 'expense',
          entityId: id,
          changes: { amountPaise: x.amount_paise },
          reason: note ?? null,
        });
        await notify(
          tx,
          x.submitted_by,
          'expense.decided',
          `Expense ${decision === 'approve' ? 'approved' : 'rejected'}`,
          '/finance/expenses',
        );
      });
      return toExpense(await one(db, sql`${EXPENSE_SELECT} where x.id = ${id}`, expenseRow));
    },

    /** Financial summary for hospital dates [from, to] (Asia/Kolkata business days). */
    async summary(from: string, to: string): Promise<FinanceSummary> {
      const day = (col: string) => sql.raw(`(${col} at time zone 'Asia/Kolkata')::date`);
      const amount = z.object({ v: bigintNumber });
      const v = async (q: ReturnType<typeof sql>) => (await one(db, q, amount)).v;
      const collected = await v(
        sql`select coalesce(sum(amount_paise), 0) as v from payments where ${day('received_at')} between ${from}::date and ${to}::date`,
      );
      const refunded = await v(
        sql`select coalesce(sum(amount_paise), 0) as v from refunds where status = 'paid' and ${day('decided_at')} between ${from}::date and ${to}::date`,
      );
      const issued = await one(
        db,
        sql`select count(*)::int as n, coalesce(sum(total_paise), 0) as total, coalesce(sum(discount_paise), 0) as discount
              from invoices where status <> 'draft' and ${day('issued_at')} between ${from}::date and ${to}::date`,
        z.object({ n: z.number(), total: bigintNumber, discount: bigintNumber }),
      );
      const credits = await v(
        sql`select coalesce(sum(amount_paise), 0) as v from billing_corrections where status = 'resolved' and ${day('resolved_at')} between ${from}::date and ${to}::date`,
      );
      const outstanding = await v(
        sql`select coalesce(sum(i.total_paise - i.paid_paise - coalesce((select sum(c.amount_paise) from billing_corrections c where c.invoice_id = i.id and c.status = 'resolved'), 0)), 0) as v
              from invoices i where i.status in ('issued', 'partially_paid')`,
      );
      const expenses = await v(
        sql`select coalesce(sum(amount_paise), 0) as v from expenses where status = 'approved' and expense_date between ${from}::date and ${to}::date`,
      );
      const byMethod = await many(
        db,
        sql`select method, coalesce(sum(amount_paise), 0) as amount, count(*)::int as n from payments
             where ${day('received_at')} between ${from}::date and ${to}::date group by method order by method`,
        z.object({ method: z.string(), amount: bigintNumber, n: z.number() }),
      );
      const byCategory = await many(
        db,
        sql`select category, coalesce(sum(amount_paise), 0) as amount from expenses
             where status = 'approved' and expense_date between ${from}::date and ${to}::date group by category order by amount desc`,
        z.object({ category: z.string(), amount: bigintNumber }),
      );
      const bySource = await many(
        db,
        sql`select it.source_type as source, coalesce(sum(it.line_total_paise), 0) as amount
              from invoice_items it join invoices i on i.id = it.invoice_id
             where it.is_active and i.status <> 'draft' and i.status <> 'void' and ${day('i.issued_at')} between ${from}::date and ${to}::date
             group by it.source_type order by amount desc`,
        z.object({ source: z.string(), amount: bigintNumber }),
      );
      const daily = await many(
        db,
        sql`select d::date::text as date,
                   coalesce((select sum(amount_paise) from payments where ${day('received_at')} = d::date), 0) as collected,
                   coalesce((select sum(amount_paise) from refunds where status = 'paid' and ${day('decided_at')} = d::date), 0) as refunded,
                   coalesce((select sum(amount_paise) from expenses where status = 'approved' and expense_date = d::date), 0) as expenses
              from generate_series(${from}::date, ${to}::date, interval '1 day') d order by d`,
        z.object({
          date: dateText,
          collected: bigintNumber,
          refunded: bigintNumber,
          expenses: bigintNumber,
        }),
      );
      return {
        from,
        to,
        collectedPaise: collected,
        collectedByMethod: byMethod.map((m) => ({
          method: m.method,
          amountPaise: m.amount,
          count: m.n,
        })),
        refundedPaise: refunded,
        netCollectedPaise: collected - refunded,
        invoicesIssued: issued.n,
        invoicedPaise: issued.total,
        discountsPaise: issued.discount,
        creditsPaise: credits,
        outstandingPaise: outstanding,
        expensesApprovedPaise: expenses,
        expensesByCategory: byCategory.map((c) => ({
          category: c.category,
          amountPaise: c.amount,
        })),
        revenueBySource: bySource.map((s) => ({ source: s.source, amountPaise: s.amount })),
        daily: daily.map((d) => ({
          date: d.date,
          collectedPaise: d.collected,
          refundedPaise: d.refunded,
          expensesPaise: d.expenses,
        })),
      };
    },
  };
}

export type FinanceService = ReturnType<typeof createFinanceService>;
