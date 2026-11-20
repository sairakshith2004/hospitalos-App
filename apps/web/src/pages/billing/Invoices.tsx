import { invoiceListSchema } from '@hospitalos/contracts';
import { useState } from 'react';

import { api } from '../../lib/api';
import { formatDateTime, formatPaise, humanize } from '../../lib/format';
import { Link, useRouter } from '../../lib/router';
import { useApi } from '../../lib/useApi';
import {
  Card,
  ErrorBanner,
  PageHeader,
  SelectInput,
  Spinner,
  StatusBadge,
  Toolbar,
} from '../../ui/core';
import { DataTable } from '../../ui/table';

export default function Invoices() {
  const { navigate } = useRouter();
  const [status, setStatus] = useState('');
  const list = useApi(
    (signal) =>
      api('/invoices', invoiceListSchema, { query: { status: status || undefined }, signal }),
    [status],
  );
  return (
    <>
      <PageHeader
        title="Invoices"
        subtitle="Charges are added automatically from consultations, dispensing and laboratory orders."
        actions={
          <Link to="/billing/corrections" className="btn btn-secondary">
            Billing corrections
          </Link>
        }
      />
      <Card>
        <Toolbar>
          <SelectInput
            label="Status"
            placeholder="All"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
            }}
            options={['draft', 'issued', 'partially_paid', 'paid', 'void'].map((s) => ({
              value: s,
              label: humanize(s),
            }))}
          />
        </Toolbar>
        {list.state === 'error' ? (
          <ErrorBanner message={list.error} onRetry={list.reload} />
        ) : list.data === undefined ? (
          <Spinner />
        ) : (
          <DataTable
            caption="Invoices"
            searchLabel="Filter by patient, MRN or invoice number"
            searchText={(i) => `${i.patient.name} ${i.patient.mrn} ${i.invoiceNo ?? ''}`}
            rows={list.data.items}
            rowKey={(i) => i.id}
            empty="No invoices."
            onRowClick={(i) => {
              navigate(`/billing/invoices/${i.id}`);
            }}
            columns={[
              {
                key: 'no',
                header: 'Invoice',
                render: (i) => <span className="mono">{i.invoiceNo ?? 'Draft'}</span>,
                sortValue: (i) => i.invoiceNo ?? '',
              },
              {
                key: 'patient',
                header: 'Patient',
                render: (i) => `${i.patient.name} · ${i.patient.mrn}`,
                sortValue: (i) => i.patient.name,
              },
              {
                key: 'issued',
                header: 'Issued',
                render: (i) => formatDateTime(i.issuedAt),
                sortValue: (i) => i.issuedAt ?? '',
              },
              { key: 'status', header: 'Status', render: (i) => <StatusBadge status={i.status} /> },
              {
                key: 'total',
                header: 'Total',
                align: 'right',
                render: (i) => formatPaise(i.totalPaise),
                sortValue: (i) => i.totalPaise,
              },
              {
                key: 'paid',
                header: 'Paid',
                align: 'right',
                render: (i) => formatPaise(i.paidPaise),
              },
              {
                key: 'due',
                header: 'Collectable',
                align: 'right',
                render: (i) => <strong>{formatPaise(i.collectablePaise)}</strong>,
                sortValue: (i) => i.collectablePaise,
              },
            ]}
          />
        )}
      </Card>
    </>
  );
}
