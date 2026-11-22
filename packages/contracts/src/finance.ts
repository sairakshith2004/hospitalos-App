import { z } from 'zod';

import { dateSchema, paiseSchema, reasonSchema, timestampSchema, uuidSchema } from './common';

/** Shared decision body: approve or reject, with an optional note (kept in the audit trail). */
export const decisionRequestSchema = z.strictObject({
  decision: z.enum(['approve', 'reject']),
  note: z.string().trim().max(500).optional(),
});

// ------------------------------------------------------------------ discounts (draft invoices)
export const discountRequestSchema = z.strictObject({
  amountPaise: z.number().int().positive().max(1_000_000_000_00),
  reason: reasonSchema,
});
export const discountSchema = z.object({
  id: uuidSchema,
  invoiceId: uuidSchema,
  invoiceNo: z.string().nullable(),
  patientName: z.string(),
  amountPaise: paiseSchema,
  reason: z.string(),
  status: z.enum(['pending', 'approved', 'rejected']),
  requestedBy: z.string(),
  requestedAt: timestampSchema,
  decidedBy: z.string().nullable(),
  decidedAt: timestampSchema.nullable(),
  decisionNote: z.string().nullable(),
});
export const discountListSchema = z.object({ items: z.array(discountSchema) });

// ------------------------------------------------------------------ refunds
export const refundRequestSchema = z.strictObject({
  amountPaise: z.number().int().positive().max(1_000_000_000_00),
  method: z.enum(['cash', 'card', 'upi', 'bank']),
  reason: reasonSchema,
});
export const refundSchema = z.object({
  id: uuidSchema,
  refundNo: z.string().nullable(),
  invoiceId: uuidSchema,
  invoiceNo: z.string().nullable(),
  patientName: z.string(),
  amountPaise: paiseSchema,
  method: z.string(),
  reason: z.string(),
  status: z.enum(['requested', 'paid', 'rejected']),
  requestedBy: z.string(),
  requestedAt: timestampSchema,
  decidedBy: z.string().nullable(),
  decidedAt: timestampSchema.nullable(),
  decisionNote: z.string().nullable(),
});
export const refundListSchema = z.object({ items: z.array(refundSchema) });

export const voidInvoiceRequestSchema = z.strictObject({ reason: reasonSchema });
export const correctionDecisionRequestSchema = z.strictObject({
  decision: z.enum(['credit', 'charge_stands']),
  note: z.string().trim().max(500).optional(),
});

// ------------------------------------------------------------------ expenses
export const EXPENSE_CATEGORIES = [
  'utilities',
  'maintenance',
  'supplies',
  'salaries',
  'rent',
  'equipment',
  'services',
  'other',
] as const;
export const expenseRequestSchema = z.strictObject({
  expenseDate: dateSchema,
  category: z.enum(EXPENSE_CATEGORIES),
  description: z.string().trim().min(3).max(300),
  vendor: z.string().trim().max(120).optional(),
  amountPaise: z.number().int().positive().max(1_000_000_000_00),
});
export const expenseSchema = z.object({
  id: uuidSchema,
  expenseDate: dateSchema,
  category: z.enum(EXPENSE_CATEGORIES),
  description: z.string(),
  vendor: z.string().nullable(),
  amountPaise: paiseSchema,
  status: z.enum(['submitted', 'approved', 'rejected']),
  submittedBy: z.string(),
  submittedAt: timestampSchema,
  decidedBy: z.string().nullable(),
  decisionNote: z.string().nullable(),
});
export const expenseListSchema = z.object({ items: z.array(expenseSchema) });

// ------------------------------------------------------------------ finance summary
export const financeSummaryQuerySchema = z.object({ from: dateSchema, to: dateSchema });
export const financeSummarySchema = z.object({
  from: dateSchema,
  to: dateSchema,
  collectedPaise: paiseSchema,
  collectedByMethod: z.array(
    z.object({ method: z.string(), amountPaise: paiseSchema, count: z.number().int() }),
  ),
  refundedPaise: paiseSchema,
  netCollectedPaise: z.number().int(),
  invoicesIssued: z.number().int(),
  invoicedPaise: paiseSchema,
  discountsPaise: paiseSchema,
  creditsPaise: paiseSchema,
  outstandingPaise: paiseSchema,
  expensesApprovedPaise: paiseSchema,
  expensesByCategory: z.array(z.object({ category: z.string(), amountPaise: paiseSchema })),
  revenueBySource: z.array(z.object({ source: z.string(), amountPaise: paiseSchema })),
  daily: z.array(
    z.object({
      date: dateSchema,
      collectedPaise: paiseSchema,
      refundedPaise: paiseSchema,
      expensesPaise: paiseSchema,
    }),
  ),
});
export type FinanceSummary = z.infer<typeof financeSummarySchema>;
