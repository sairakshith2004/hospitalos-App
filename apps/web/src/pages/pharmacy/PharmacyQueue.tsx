import { prescriptionListSchema } from '@hospitalos/contracts';
import { useEffect } from 'react';

import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useRouter } from '../../lib/router';
import { useApi } from '../../lib/useApi';
import { Badge, Button, Card, ErrorBanner, PageHeader, Spinner, StatusBadge } from '../../ui/core';
import { DataTable } from '../../ui/table';

/** Prescriptions waiting to be dispensed, oldest first. Refreshes every 30 s. */
export default function PharmacyQueue() {
  const { navigate } = useRouter();
  const list = useApi((signal) => api('/prescriptions', prescriptionListSchema, { signal }), []);
  useEffect(() => {
    const t = window.setInterval(list.reload, 30_000);
    return () => {
      window.clearInterval(t);
    };
  }, [list.reload]);
  return (
    <>
      <PageHeader
        title="Prescription queue"
        subtitle="Issued and partly dispensed prescriptions."
        actions={<Button onClick={list.reload}>Refresh</Button>}
      />
      <Card>
        {list.state === 'error' ? (
          <ErrorBanner message={list.error} onRetry={list.reload} />
        ) : list.data === undefined ? (
          <Spinner />
        ) : (
          <DataTable
            caption="Prescriptions"
            searchLabel="Filter by patient, MRN, Rx or doctor"
            searchText={(p) => `${p.patient.name} ${p.patient.mrn} ${p.rxNo} ${p.doctorName}`}
            rows={list.data.items}
            rowKey={(p) => p.id}
            empty="No prescriptions waiting."
            onRowClick={(p) => {
              navigate(`/pharmacy/prescriptions/${p.id}`);
            }}
            columns={[
              { key: 'rx', header: 'Rx', render: (p) => <span className="mono">{p.rxNo}</span> },
              {
                key: 'at',
                header: 'Issued',
                render: (p) => formatDateTime(p.issuedAt),
                sortValue: (p) => p.issuedAt,
              },
              {
                key: 'patient',
                header: 'Patient',
                render: (p) => `${p.patient.name} · ${p.patient.mrn}`,
                sortValue: (p) => p.patient.name,
              },
              { key: 'doctor', header: 'Doctor', render: (p) => p.doctorName },
              { key: 'items', header: 'Items', align: 'right', render: (p) => p.items.length },
              {
                key: 'valid',
                header: 'Valid until',
                render: (p) =>
                  p.expired ? <Badge tone="danger">Expired</Badge> : formatDate(p.validUntil),
              },
              {
                key: 'allergy',
                header: 'Allergies',
                render: (p) =>
                  p.allergies.length > 0 ? (
                    <Badge tone="danger">{p.allergies.length} recorded</Badge>
                  ) : (
                    '—'
                  ),
              },
              { key: 'status', header: 'Status', render: (p) => <StatusBadge status={p.status} /> },
            ]}
          />
        )}
      </Card>
    </>
  );
}
