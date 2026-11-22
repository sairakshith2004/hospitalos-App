import { LAB_STATUSES, labOrderListSchema } from '@hospitalos/contracts';
import { useEffect, useState } from 'react';

import { api } from '../../lib/api';
import { formatDateTime, humanize } from '../../lib/format';
import { useRouter } from '../../lib/router';
import { useApi } from '../../lib/useApi';
import {
  Button,
  Card,
  ErrorBanner,
  PageHeader,
  SelectInput,
  Spinner,
  StatusBadge,
  Toolbar,
} from '../../ui/core';
import { DataTable } from '../../ui/table';

export default function LabWorklist() {
  const { navigate } = useRouter();
  const [status, setStatus] = useState('');
  const list = useApi(
    (signal) =>
      api('/lab-orders', labOrderListSchema, { query: { status: status || undefined }, signal }),
    [status],
  );
  useEffect(() => {
    const t = window.setInterval(list.reload, 30_000);
    return () => {
      window.clearInterval(t);
    };
  }, [list.reload]);
  return (
    <>
      <PageHeader
        title="Laboratory worklist"
        subtitle="Urgent orders first. Updates every 30 seconds."
        actions={<Button onClick={list.reload}>Refresh</Button>}
      />
      <Card>
        <Toolbar>
          <SelectInput
            label="Status"
            placeholder="All open and recent"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
            }}
            options={LAB_STATUSES.map((s) => ({ value: s, label: humanize(s) }))}
          />
        </Toolbar>
        {list.state === 'error' ? (
          <ErrorBanner message={list.error} onRetry={list.reload} />
        ) : list.data === undefined ? (
          <Spinner />
        ) : (
          <DataTable
            caption="Laboratory orders"
            searchLabel="Filter by patient, MRN, order, test or barcode"
            searchText={(o) =>
              `${o.patient.name} ${o.patient.mrn} ${o.orderNo} ${o.test.name} ${o.sampleBarcode ?? ''}`
            }
            rows={list.data.items}
            rowKey={(o) => o.id}
            empty="No laboratory orders."
            onRowClick={(o) => {
              navigate(`/lab/orders/${o.id}`);
            }}
            columns={[
              {
                key: 'no',
                header: 'Order',
                render: (o) => <span className="mono">{o.orderNo}</span>,
              },
              {
                key: 'pri',
                header: 'Priority',
                render: (o) => <StatusBadge status={o.priority} />,
                sortValue: (o) => (o.priority === 'urgent' ? 0 : 1),
              },
              {
                key: 'test',
                header: 'Test',
                render: (o) => `${o.test.name} (${o.test.sampleType})`,
                sortValue: (o) => o.test.name,
              },
              {
                key: 'patient',
                header: 'Patient',
                render: (o) => `${o.patient.name} · ${o.patient.mrn}`,
                sortValue: (o) => o.patient.name,
              },
              {
                key: 'at',
                header: 'Ordered',
                render: (o) => formatDateTime(o.orderedAt),
                sortValue: (o) => o.orderedAt,
              },
              {
                key: 'sample',
                header: 'Sample',
                render: (o) =>
                  o.sampleBarcode ? <span className="mono">{o.sampleBarcode}</span> : '—',
              },
              { key: 'status', header: 'Status', render: (o) => <StatusBadge status={o.status} /> },
            ]}
          />
        )}
      </Card>
    </>
  );
}
