import { correctionListSchema } from '@hospitalos/contracts';

import { api } from '../../lib/api';
import { formatDateTime, formatPaise, humanize } from '../../lib/format';
import { Link, useRouter } from '../../lib/router';
import { usePermissions } from '../../session/session';
import { useApi } from '../../lib/useApi';
import { Card, ErrorBanner, PageHeader, Spinner } from '../../ui/core';
import { DataTable } from '../../ui/table';

/** Open billing corrections: charges for services cancelled after the invoice was issued. */
export default function Corrections() {
  const { navigate } = useRouter();
  const { can } = usePermissions();
  const list = useApi(
    (signal) => api('/billing-corrections', correctionListSchema, { signal }),
    [],
  );
  return (
    <>
      <PageHeader
        title="Billing corrections"
        subtitle="Waiting for a Finance decision. They are not collectable meanwhile."
        actions={
          can('credit_note:create') ? (
            <Link to="/finance/approvals" className="btn btn-primary">
              Decide in Finance approvals
            </Link>
          ) : undefined
        }
      />
      <Card>
        {list.state === 'error' ? (
          <ErrorBanner message={list.error} onRetry={list.reload} />
        ) : list.data === undefined ? (
          <Spinner />
        ) : (
          <DataTable
            rows={list.data.items}
            rowKey={(c) => c.id}
            empty="No open corrections."
            onRowClick={(c) => {
              navigate(`/billing/invoices/${c.invoiceId}`);
            }}
            columns={[
              {
                key: 'inv',
                header: 'Invoice',
                render: (c) => <span className="mono">{c.invoiceNo ?? 'Draft'}</span>,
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
              { key: 'at', header: 'Raised', render: (c) => formatDateTime(c.initiatedAt) },
              {
                key: 'ref',
                header: 'Refund',
                render: (c) => (c.refundMayBeDue ? 'May be due' : '—'),
              },
            ]}
          />
        )}
      </Card>
    </>
  );
}
