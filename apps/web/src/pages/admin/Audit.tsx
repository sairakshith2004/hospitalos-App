import { authAuditListSchema } from '@hospitalos/contracts';
import { useState } from 'react';

import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useApi } from '../../lib/useApi';
import { Card, ErrorBanner, PageHeader, Spinner, TextInput, Toolbar } from '../../ui/core';
import { DataTable } from '../../ui/table';

/** Recent security and account events (sign-ins, lockouts, role and password changes). */
export default function Audit() {
  const list = useApi((signal) => api('/admin/audit/auth', authAuditListSchema, { signal }), []);
  const [filter, setFilter] = useState('');
  const rows = (list.data?.items ?? []).filter(
    (r) =>
      !filter ||
      `${r.action} ${r.actorLabel ?? ''} ${r.entityType} ${r.reason ?? ''}`
        .toLowerCase()
        .includes(filter.toLowerCase()),
  );
  return (
    <>
      <PageHeader title="Audit log" subtitle="Append-only. Times shown in IST." />
      <Card>
        <Toolbar>
          <TextInput
            label="Filter"
            placeholder="Action, actor, reason…"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
            }}
          />
        </Toolbar>
        {list.state === 'error' ? (
          <ErrorBanner message={list.error} onRetry={list.reload} />
        ) : list.data === undefined ? (
          <Spinner />
        ) : (
          <DataTable
            rows={rows}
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
              {
                key: 'who',
                header: 'Actor',
                render: (r) =>
                  r.actorLabel ??
                  (r.actorUserId ? (
                    <span className="mono">{r.actorUserId.slice(0, 8)}</span>
                  ) : (
                    'system'
                  )),
              },
              {
                key: 'e',
                header: 'Record',
                render: (r) => `${r.entityType}${r.entityId ? ` ${r.entityId.slice(0, 8)}` : ''}`,
              },
              { key: 'r', header: 'Reason', render: (r) => r.reason ?? '' },
            ]}
          />
        )}
      </Card>
    </>
  );
}
