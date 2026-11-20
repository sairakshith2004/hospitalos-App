import {
  correctionDecisionRequestSchema,
  dateSchema,
  decisionRequestSchema,
  discountListSchema,
  discountRequestSchema,
  discountSchema,
  expenseListSchema,
  expenseRequestSchema,
  expenseSchema,
  financeSummaryQuerySchema,
  financeSummarySchema,
  refundListSchema,
  refundRequestSchema,
  refundSchema,
  voidInvoiceRequestSchema,
} from '@hospitalos/contracts';
import { Router } from 'express';
import { z } from 'zod';

import { authOf, metaOf } from '../../http/context';
import { idParam } from '../../http/params';
import { AppError } from '../../lib/errors';
import { requireAnyPermission, requirePermission } from '../../middleware/authenticate';

import type { FinanceService } from './finance.service';

const MAX_RANGE_DAYS = 366;
function range(query: unknown): { from: string; to: string } {
  const { from, to } = financeSummaryQuerySchema.parse(query);
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (days < 0) throw new AppError(400, 'VALIDATION_FAILED', '"to" must be on or after "from".');
  if (days > MAX_RANGE_DAYS)
    throw new AppError(400, 'VALIDATION_FAILED', 'Choose a range of at most one year.');
  return { from, to };
}

/** Finance (W5): discounts, refunds, voids, correction decisions, expenses, summaries. */
export function financeRouter(finance: FinanceService): Router {
  const router = Router();

  router.get(
    '/discounts',
    requireAnyPermission(['discount:apply', 'discount:approve']),
    async (req, res) => {
      const status = z.enum(['pending', 'approved', 'rejected']).optional().parse(req.query.status);
      res
        .set('Cache-Control', 'no-store')
        .json(discountListSchema.parse({ items: await finance.discounts(status) }));
    },
  );
  router.post('/invoices/:id/discounts', requirePermission('discount:apply'), async (req, res) => {
    const body = discountRequestSchema.parse(req.body);
    res
      .status(201)
      .json(
        discountSchema.parse(
          await finance.requestDiscount(
            authOf(req),
            idParam(req.params.id),
            body.amountPaise,
            body.reason,
            metaOf(req),
          ),
        ),
      );
  });
  router.post(
    '/discounts/:id/decision',
    requirePermission('discount:approve'),
    async (req, res) => {
      const body = decisionRequestSchema.parse(req.body);
      res.json(
        discountSchema.parse(
          await finance.decideDiscount(
            authOf(req),
            idParam(req.params.id),
            body.decision,
            body.note,
            metaOf(req),
          ),
        ),
      );
    },
  );

  router.get(
    '/refunds',
    requireAnyPermission(['refund:request', 'refund:approve']),
    async (req, res) => {
      const status = z.enum(['requested', 'paid', 'rejected']).optional().parse(req.query.status);
      res
        .set('Cache-Control', 'no-store')
        .json(refundListSchema.parse({ items: await finance.refunds(status) }));
    },
  );
  router.post('/invoices/:id/refunds', requirePermission('refund:request'), async (req, res) => {
    const body = refundRequestSchema.parse(req.body);
    res
      .status(201)
      .json(
        refundSchema.parse(
          await finance.requestRefund(authOf(req), idParam(req.params.id), body, metaOf(req)),
        ),
      );
  });
  router.post('/refunds/:id/decision', requirePermission('refund:approve'), async (req, res) => {
    const body = decisionRequestSchema.parse(req.body);
    res.json(
      refundSchema.parse(
        await finance.decideRefund(
          authOf(req),
          idParam(req.params.id),
          body.decision,
          body.note,
          metaOf(req),
        ),
      ),
    );
  });

  router.post('/invoices/:id/void', requirePermission('invoice:void'), async (req, res) => {
    const body = voidInvoiceRequestSchema.parse(req.body);
    await finance.voidInvoice(authOf(req), idParam(req.params.id), body.reason, metaOf(req));
    res.status(204).end();
  });
  router.post(
    '/billing-corrections/:id/decision',
    requirePermission('credit_note:create'),
    async (req, res) => {
      const body = correctionDecisionRequestSchema.parse(req.body);
      res.json(
        await finance.decideCorrection(
          authOf(req),
          idParam(req.params.id),
          body.decision,
          body.note,
          metaOf(req),
        ),
      );
    },
  );

  router.get(
    '/expenses',
    requireAnyPermission(['expense:create', 'expense:approve', 'report:finance']),
    async (req, res) => {
      const from = dateSchema.parse(req.query.from);
      const to = dateSchema.parse(req.query.to);
      const status = z
        .enum(['submitted', 'approved', 'rejected'])
        .optional()
        .parse(req.query.status);
      res
        .set('Cache-Control', 'no-store')
        .json(expenseListSchema.parse({ items: await finance.expenses(from, to, status) }));
    },
  );
  router.post('/expenses', requirePermission('expense:create'), async (req, res) => {
    const body = expenseRequestSchema.parse(req.body);
    res
      .status(201)
      .json(expenseSchema.parse(await finance.createExpense(authOf(req), body, metaOf(req))));
  });
  router.post('/expenses/:id/decision', requirePermission('expense:approve'), async (req, res) => {
    const body = decisionRequestSchema.parse(req.body);
    res.json(
      expenseSchema.parse(
        await finance.decideExpense(
          authOf(req),
          idParam(req.params.id),
          body.decision,
          body.note,
          metaOf(req),
        ),
      ),
    );
  });

  router.get('/reports/finance', requirePermission('report:finance'), async (req, res) => {
    const { from, to } = range(req.query);
    res
      .set('Cache-Control', 'no-store')
      .json(financeSummarySchema.parse(await finance.summary(from, to)));
  });

  return router;
}
