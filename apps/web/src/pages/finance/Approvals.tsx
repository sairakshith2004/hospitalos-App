import { correctionListSchema, discountListSchema, refundListSchema } from '@hospitalos/contracts';
import { z } from 'zod';

import { api } from '../../lib/api';
import { formatDateTime, formatPaise, humanize } from '../../lib/format';
import { Link } from '../../lib/router';
import { useApi } from '../../lib/useApi';
import { usePermissions } from '../../session/session';
import { Card, ErrorBanner, PageHeader, Spinner } from '../../ui/core';
import { DecisionButtons } from '../../ui/decide';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

/** Everything waiting for a Finance decision. The requester can never decide their own request (server rule). */
export default function Approvals() {
  const { can } = usePermissions();
  const toast = useToast();
  const discounts = useApi(
    (s) => api('/discounts', discountListSchema, { query: { status: 'pending' }, signal: s }),
    [],
    can('discount:approve'),
  );
  const refunds = useApi(
    (s) => api('/refunds', refundListSchema, { query: { status: 'requested' }, signal: s }),
    [],
    can('refund:approve'),
  );
  const corrections = useApi(
    (s) => api('/billing-corrections', correctionListSchema, { signal: s }),
    [],
    can('credit_note:create'),
  );
  return (
    <>
      <PageHeader
        title="Finance approvals"
        subtitle="Discounts, refunds and billing corrections waiting for a decision."
      />
      {can('discount:approve') ? (
        <Card title="Discounts (draft invoices)">
          {discounts.state === 'error' ? (
            <ErrorBanner message={discounts.error} onRetry={discounts.reload} />
          ) : discounts.data === undefined ? (
            <Spinner />
          ) : (
            <DataTable
              rows={discounts.data.items}
              rowKey={(d) => d.id}
              empty="No discounts waiting."
              columns={[
                {
                  key: 'inv',
                  header: 'Invoice',
                  render: (d) => (
                    <Link to={`/billing/invoices/${d.invoiceId}`}>{d.invoiceNo ?? 'Draft'}</Link>
                  ),
                },
                { key: 'p', header: 'Patient', render: (d) => d.patientName },
                {
                  key: 'a',
                  header: 'Amount',
                  align: 'right',
                  render: (d) => formatPaise(d.amountPaise),
                },
                { key: 'r', header: 'Reason', render: (d) => d.reason },
                {
                  key: 'by',
                  header: 'Requested by',
                  render: (d) => `${d.requestedBy}, ${formatDateTime(d.requestedAt)}`,
                },
                {
                  key: 'x',
                  header: 'Decision',
                  render: (d) => (
                    <DecisionButtons
                      label="discount"
                      onDecide={async (decision, note) => {
                        await api(`/discounts/${d.id}/decision`, z.unknown(), {
                          method: 'POST',
                          body: { decision, ...(note ? { note } : {}) },
                        });
                        toast.success(
                          `Discount ${decision === 'approve' ? 'approved' : 'rejected'}.`,
                        );
                        discounts.reload();
                      }}
                    />
                  ),
                },
              ]}
            />
          )}
        </Card>
      ) : null}
      {can('refund:approve') ? (
        <Card title="Refunds">
          {refunds.state === 'error' ? (
            <ErrorBanner message={refunds.error} onRetry={refunds.reload} />
          ) : refunds.data === undefined ? (
            <Spinner />
          ) : (
            <DataTable
              rows={refunds.data.items}
              rowKey={(r) => r.id}
              empty="No refunds waiting."
              columns={[
                {
                  key: 'inv',
                  header: 'Invoice',
                  render: (r) => (
                    <Link to={`/billing/invoices/${r.invoiceId}`}>{r.invoiceNo ?? '—'}</Link>
                  ),
                },
                { key: 'p', header: 'Patient', render: (r) => r.patientName },
                {
                  key: 'a',
                  header: 'Amount',
                  align: 'right',
                  render: (r) => formatPaise(r.amountPaise),
                },
                { key: 'm', header: 'Method', render: (r) => r.method.toUpperCase() },
                { key: 'r', header: 'Reason', render: (r) => r.reason },
                { key: 'by', header: 'Requested by', render: (r) => r.requestedBy },
                {
                  key: 'x',
                  header: 'Decision',
                  render: (r) => (
                    <DecisionButtons
                      label="refund (paid out on approval)"
                      onDecide={async (decision, note) => {
                        await api(`/refunds/${r.id}/decision`, z.unknown(), {
                          method: 'POST',
                          body: { decision, ...(note ? { note } : {}) },
                        });
                        toast.success(
                          decision === 'approve'
                            ? 'Refund approved and recorded as paid.'
                            : 'Refund rejected.',
                        );
                        refunds.reload();
                      }}
                    />
                  ),
                },
              ]}
            />
          )}
        </Card>
      ) : null}
      {can('credit_note:create') ? (
        <Card title="Billing corrections (cancelled services on issued invoices)">
          {corrections.state === 'error' ? (
            <ErrorBanner message={corrections.error} onRetry={corrections.reload} />
          ) : corrections.data === undefined ? (
            <Spinner />
          ) : (
            <DataTable
              rows={corrections.data.items}
              rowKey={(c) => c.id}
              empty="No open corrections."
              columns={[
                {
                  key: 'inv',
                  header: 'Invoice',
                  render: (c) => (
                    <Link to={`/billing/invoices/${c.invoiceId}`}>{c.invoiceNo ?? 'Draft'}</Link>
                  ),
                },
                { key: 'p', header: 'Patient', render: (c) => c.patientName },
                {
                  key: 'a',
                  header: 'Amount',
                  align: 'right',
                  render: (c) => formatPaise(c.amountPaise),
                },
                { key: 'o', header: 'Origin', render: (c) => humanize(c.origin) },
                { key: 'r', header: 'Reason', render: (c) => c.reason },
                {
                  key: 'x',
                  header: 'Decision',
                  render: (c) => (
                    <DecisionButtons
                      label="credit (approve = credit note, reject = charge stands)"
                      onDecide={async (decision, note) => {
                        const r = z.object({ refundMayBeDue: z.boolean() }).parse(
                          await api(`/billing-corrections/${c.id}/decision`, z.unknown(), {
                            method: 'POST',
                            body: {
                              decision: decision === 'approve' ? 'credit' : 'charge_stands',
                              ...(note ? { note } : {}),
                            },
                          }),
                        );
                        toast.success(
                          decision === 'approve'
                            ? `Credited.${r.refundMayBeDue ? ' The patient paid more than now due: request a refund.' : ''}`
                            : 'Charge stands.',
                        );
                        corrections.reload();
                      }}
                    />
                  ),
                },
              ]}
            />
          )}
        </Card>
      ) : null}
    </>
  );
}
