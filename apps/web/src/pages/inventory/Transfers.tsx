import { transferListSchema } from '@hospitalos/contracts';
import { useState } from 'react';
import { z } from 'zod';

import { api } from '../../lib/api';
import { formatDateTime, humanize } from '../../lib/format';
import { useApi } from '../../lib/useApi';
import { usePermissions } from '../../session/session';
import {
  Card,
  ErrorBanner,
  PageHeader,
  SelectInput,
  Spinner,
  StatusBadge,
  Toolbar,
} from '../../ui/core';
import { ConfirmDialog } from '../../ui/dialog';
import { Button } from '../../ui/core';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

/** Transfers between locations. Dispatch from a stock item's batch; the receiving location confirms here. */
export default function Transfers() {
  const { canAny } = usePermissions();
  const toast = useToast();
  const [status, setStatus] = useState('in_transit');
  const [receive, setReceive] = useState<string | null>(null);
  const list = useApi(
    (s) =>
      api('/stock-transfers', transferListSchema, {
        query: { status: status || undefined },
        signal: s,
      }),
    [status],
  );
  return (
    <>
      <PageHeader
        title="Stock transfers"
        subtitle="Start a transfer from a batch on the stock item page."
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
            options={['in_transit', 'received'].map((s) => ({ value: s, label: humanize(s) }))}
          />
        </Toolbar>
        {list.state === 'error' ? (
          <ErrorBanner message={list.error} onRetry={list.reload} />
        ) : list.data === undefined ? (
          <Spinner />
        ) : (
          <DataTable
            rows={list.data.items}
            rowKey={(t) => t.id}
            empty="No transfers."
            columns={[
              { key: 'i', header: 'Item', render: (t) => `${t.itemName} · ${t.batchNo}` },
              { key: 'f', header: 'From', render: (t) => t.fromLocation },
              { key: 't', header: 'To', render: (t) => t.toLocation },
              { key: 'q', header: 'Qty', align: 'right', render: (t) => t.qty },
              {
                key: 'd',
                header: 'Dispatched',
                render: (t) => `${t.dispatchedBy}, ${formatDateTime(t.dispatchedAt)}`,
              },
              {
                key: 'r',
                header: 'Received',
                render: (t) =>
                  t.receivedBy ? `${t.receivedBy}, ${formatDateTime(t.receivedAt)}` : '—',
              },
              {
                key: 's',
                header: 'Status',
                render: (t) => (
                  <StatusBadge
                    status={t.status === 'in_transit' ? 'pending' : 'received'}
                    label={humanize(t.status)}
                  />
                ),
              },
              {
                key: 'x',
                header: '',
                render: (t) =>
                  t.status === 'in_transit' &&
                  canAny(['stock_transfer:receive_pharmacy', 'stock_transfer:receive_store']) ? (
                    <Button
                      variant="primary"
                      onClick={() => {
                        setReceive(t.id);
                      }}
                    >
                      Confirm receipt
                    </Button>
                  ) : null,
              },
            ]}
          />
        )}
      </Card>
      <ConfirmDialog
        open={receive !== null}
        title="Confirm receipt"
        message="Confirm that the full quantity arrived. The stock is added at the receiving location."
        confirmLabel="Received"
        onConfirm={async () => {
          await api(`/stock-transfers/${receive ?? ''}/receive`, z.unknown(), { method: 'POST' });
          toast.success('Transfer received.');
          list.reload();
        }}
        onClose={() => {
          setReceive(null);
        }}
      />
    </>
  );
}
