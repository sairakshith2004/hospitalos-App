import { auditListSchema } from '@hospitalos/contracts';
import { useState } from 'react';

import { api } from '../../lib/api';
import { formatDateTime, hospitalToday } from '../../lib/format';
import { Link } from '../../lib/router';
import { useApi } from '../../lib/useApi';
import { Card, ErrorBanner, PageHeader, Spinner, TextInput, Toolbar } from '../../ui/core';
import { DataTable } from '../../ui/table';

/** The append-only audit trail: who did what, when, to which record. Times in IST. */
export default function Audit() {
  const [from, setFrom] = useState(hospitalToday());
  const [to, setTo] = useState(hospitalToday());
  const [action, setAction] = useState('');
  const [entity, setEntity] = useState('');
  const list = useApi(
    (s) =>
      api('/admin/audit', auditListSchema, {
        query: {
          from,
          to,
          action: action.trim() || undefined,
          entityType: entity.trim() || undefined,
          limit: 500,
        },
        signal: s,
      }),
    [from, to, action, entity],
  );
  return (
    <>
      <PageHeader
        title="Audit log"
        subtitle="Append-only. Up to 500 most recent matching events."
      />
      <Card>
        <Toolbar>
          <TextInput
            label="From"
            type="date"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
            }}
          />
          <TextInput
            label="To"
            type="date"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
            }}
          />
          <TextInput
            label="Action starts with"
            placeholder="e.g. auth. or patient."
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
            }}
          />
          <TextInput
            label="Record type"
            placeholder="e.g. invoice"
            value={entity}
            onChange={(e) => {
              setEntity(e.target.value);
            }}
          />
        </Toolbar>
        {list.state === 'error' ? (
          <ErrorBanner message={list.error} onRetry={list.reload} />
        ) : list.data === undefined ? (
          <Spinner />
        ) : (
          <DataTable
            caption="Audit events"
            searchText={(r) => `${r.action} ${r.actor} ${r.entityType} ${r.reason ?? ''}`}
            rows={list.data.items}
            rowKey={(r) => r.id}
            empty="No events."
            pageSize={50}
            columns={[
              {
                key: 'at',
                header: 'When',
                render: (r) => formatDateTime(r.occurredAt),
                sortValue: (r) => r.occurredAt,
              },
              {
                key: 'a',
                header: 'Action',
                render: (r) => <span className="mono">{r.action}</span>,
                sortValue: (r) => r.action,
              },
              { key: 'who', header: 'By', render: (r) => r.actor, sortValue: (r) => r.actor },
              {
                key: 'e',
                header: 'Record',
                render: (r) => `${r.entityType}${r.entityId ? ` ${r.entityId.slice(0, 8)}` : ''}`,
              },
              {
                key: 'p',
                header: 'Patient',
                render: (r) =>
                  r.patientId ? <Link to={`/patients/${r.patientId}`}>open</Link> : '',
              },
              { key: 'r', header: 'Reason', render: (r) => r.reason ?? '' },
              {
                key: 'ip',
                header: 'Address',
                render: (r) => <span className="mono">{r.ip ?? ''}</span>,
              },
            ]}
          />
        )}
      </Card>
    </>
  );
}
