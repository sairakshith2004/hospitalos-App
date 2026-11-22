import {
  locationListSchema,
  stockItemDetailSchema,
  stockItemSchema,
  type Permission,
} from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';
import { z } from 'zod';

import { api, messageOf } from '../../lib/api';
import { formatDate, formatDateTime, formatPaise, humanize } from '../../lib/format';
import { useApi } from '../../lib/useApi';
import { usePermissions } from '../../session/session';
import {
  Badge,
  Button,
  Card,
  ErrorBanner,
  PageHeader,
  SelectInput,
  Spinner,
  StatusBadge,
  TextInput,
} from '../../ui/core';
import { Modal } from '../../ui/dialog';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

type Batch = z.infer<typeof stockItemDetailSchema>['batches'][number];
const adjustPerm = (kind: string): Permission =>
  kind === 'pharmacy' ? 'stock:adjust_pharmacy' : 'stock:adjust_store';
const dispatchPerm = (kind: string): Permission =>
  kind === 'pharmacy' ? 'stock_transfer:dispatch_pharmacy' : 'stock_transfer:dispatch_store';

export default function StockItem({ params }: { params: Record<string, string> }) {
  const id = params.id ?? '';
  const { can } = usePermissions();
  const toast = useToast();
  const d = useApi((s) => api(`/stock-items/${id}`, stockItemDetailSchema, { signal: s }), [id]);
  const [adjust, setAdjust] = useState<Batch | null>(null);
  const [transfer, setTransfer] = useState<Batch | null>(null);
  const [editing, setEditing] = useState(false);
  if (d.state === 'error') return <ErrorBanner message={d.error} onRetry={d.reload} />;
  if (d.data === undefined) return <Spinner />;
  const { item, batches, movements } = d.data;
  return (
    <>
      <PageHeader
        title={item.name}
        subtitle={
          <>
            <span className="mono">{item.sku}</span> · {humanize(item.kind)} · usable{' '}
            {item.usableQty} {item.baseUnit} · reorder at {item.reorderLevel}{' '}
            {item.lowStock ? <Badge tone="warning">Low stock</Badge> : null}
          </>
        }
        actions={
          can('medicine:catalog_manage') ? (
            <Button
              onClick={() => {
                setEditing(true);
              }}
            >
              Reorder level / status
            </Button>
          ) : undefined
        }
      />
      <Card title="Batches">
        <DataTable
          rows={batches}
          rowKey={(b) => b.id}
          empty="No batches yet. Stock arrives through goods receipts."
          columns={[
            { key: 'b', header: 'Batch', render: (b) => <span className="mono">{b.batchNo}</span> },
            { key: 'l', header: 'Location', render: (b) => b.locationName },
            {
              key: 'e',
              header: 'Expiry',
              render: (b) => (
                <>
                  {formatDate(b.expiryDate)}{' '}
                  {b.expired ? <Badge tone="danger">Expired</Badge> : null}
                </>
              ),
              sortValue: (b) => b.expiryDate ?? '9999',
            },
            {
              key: 'q',
              header: 'On hand',
              align: 'right',
              render: (b) => b.qtyOnHand,
              sortValue: (b) => b.qtyOnHand,
            },
            {
              key: 'c',
              header: 'Unit cost',
              align: 'right',
              render: (b) => formatPaise(b.unitCostPaise),
            },
            {
              key: 'p',
              header: 'Sale price',
              align: 'right',
              render: (b) => formatPaise(b.salePricePaise),
            },
            { key: 's', header: 'Status', render: (b) => <StatusBadge status={b.status} /> },
            {
              key: 'x',
              header: '',
              render: (b) => (
                <div className="row-actions">
                  {can(adjustPerm(b.locationKind)) ? (
                    <Button
                      onClick={() => {
                        setAdjust(b);
                      }}
                    >
                      Adjust
                    </Button>
                  ) : null}
                  {can(dispatchPerm(b.locationKind)) &&
                  b.qtyOnHand > 0 &&
                  !b.expired &&
                  b.status === 'active' ? (
                    <Button
                      onClick={() => {
                        setTransfer(b);
                      }}
                    >
                      Transfer
                    </Button>
                  ) : null}
                </div>
              ),
            },
          ]}
        />
      </Card>
      <Card title="Movement history (append-only ledger)">
        <DataTable
          rows={movements}
          rowKey={(m) => m.id}
          empty="No movements."
          pageSize={50}
          columns={[
            { key: 't', header: 'When', render: (m) => formatDateTime(m.occurredAt) },
            { key: 'b', header: 'Batch', render: (m) => <span className="mono">{m.batchNo}</span> },
            { key: 'l', header: 'Location', render: (m) => m.locationName },
            { key: 'k', header: 'Movement', render: (m) => humanize(m.kind) },
            {
              key: 'q',
              header: 'Qty',
              align: 'right',
              render: (m) => (m.qty > 0 ? `+${String(m.qty)}` : String(m.qty)),
            },
            { key: 'bal', header: 'Balance', align: 'right', render: (m) => m.balanceAfter },
            {
              key: 'r',
              header: 'Reason / ref',
              render: (m) => m.reason ?? (m.refType ? humanize(m.refType) : ''),
            },
            { key: 'a', header: 'By', render: (m) => m.actor },
          ]}
        />
      </Card>
      <AdjustDialog
        batch={adjust}
        onClose={() => {
          setAdjust(null);
        }}
        onDone={() => {
          toast.success('Stock adjusted.');
          d.reload();
        }}
      />
      <TransferDialog
        batch={transfer}
        onClose={() => {
          setTransfer(null);
        }}
        onDone={() => {
          toast.success('Transfer dispatched. The receiving location must confirm receipt.');
          d.reload();
        }}
      />
      <EditItemDialog
        open={editing}
        itemId={item.id}
        reorder={item.reorderLevel}
        active={item.active}
        onClose={() => {
          setEditing(false);
        }}
        onDone={() => {
          toast.success('Item updated.');
          d.reload();
        }}
      />
    </>
  );
}

function AdjustDialog({
  batch,
  onClose,
  onDone,
}: {
  batch: Batch | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [direction, setDirection] = useState('out');
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (!batch) return;
    setBusy(true);
    setError(null);
    try {
      await api('/stock-adjustments', z.unknown(), {
        method: 'POST',
        body: { batchId: batch.id, direction, qty: Number(qty), reason: reason.trim() },
      });
      setQty('');
      setReason('');
      onDone();
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={batch !== null} title={`Adjust batch ${batch?.batchNo ?? ''}`} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="stack">
        <p>
          On hand: {batch?.qtyOnHand ?? 0} at {batch?.locationName}. Stock can never go below zero.
        </p>
        <div className="form-grid">
          <SelectInput
            label="Direction"
            value={direction}
            onChange={(e) => {
              setDirection(e.target.value);
            }}
            options={[
              { value: 'out', label: 'Remove (damaged, expired, count difference)' },
              { value: 'in', label: 'Add (count difference found)' },
            ]}
          />
          <TextInput
            label="Quantity"
            type="number"
            min={1}
            required
            value={qty}
            onChange={(e) => {
              setQty(e.target.value);
            }}
          />
        </div>
        <TextInput
          label="Reason (kept in the ledger and audit trail)"
          required
          minLength={3}
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
          }}
        />
        {error ? <ErrorBanner message={error} /> : null}
        <div className="modal-footer">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Record adjustment
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function TransferDialog({
  batch,
  onClose,
  onDone,
}: {
  batch: Batch | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const locations = useApi(
    (s) => api('/locations', locationListSchema, { signal: s }),
    [],
    batch !== null,
  );
  const [to, setTo] = useState('');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (!batch) return;
    setBusy(true);
    setError(null);
    try {
      await api('/stock-transfers', z.unknown(), {
        method: 'POST',
        body: {
          fromBatchId: batch.id,
          toLocationId: to,
          qty: Number(qty),
          ...(note.trim() ? { note: note.trim() } : {}),
        },
      });
      setQty('');
      onDone();
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={batch !== null}
      title={`Transfer from batch ${batch?.batchNo ?? ''}`}
      onClose={onClose}
    >
      <form onSubmit={(e) => void submit(e)} className="stack">
        <div className="form-grid">
          <SelectInput
            label="To location"
            required
            placeholder="Select…"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
            }}
            options={(locations.data?.items ?? [])
              .filter((l) => l.id !== batch?.locationId)
              .map((l) => ({ value: l.id, label: `${l.name} (${l.kind})` }))}
          />
          <TextInput
            label={`Quantity (max ${String(batch?.qtyOnHand ?? 0)})`}
            type="number"
            min={1}
            max={batch?.qtyOnHand}
            required
            value={qty}
            onChange={(e) => {
              setQty(e.target.value);
            }}
          />
        </div>
        <TextInput
          label="Note"
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
          }}
        />
        {error ? <ErrorBanner message={error} /> : null}
        <div className="modal-footer">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy} disabled={!to}>
            Dispatch
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function EditItemDialog({
  open,
  itemId,
  reorder,
  active,
  onClose,
  onDone,
}: {
  open: boolean;
  itemId: string;
  reorder: number;
  active: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const [level, setLevel] = useState(String(reorder));
  const [isActive, setIsActive] = useState(active ? 'yes' : 'no');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/stock-items/${itemId}`, stockItemSchema, {
        method: 'PATCH',
        body: { reorderLevel: Number(level), active: isActive === 'yes', reason: reason.trim() },
      });
      onDone();
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} title="Reorder level and status" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="stack">
        <div className="form-grid">
          <TextInput
            label="Reorder level"
            type="number"
            min={0}
            value={level}
            onChange={(e) => {
              setLevel(e.target.value);
            }}
          />
          <SelectInput
            label="Status"
            value={isActive}
            onChange={(e) => {
              setIsActive(e.target.value);
            }}
            options={[
              { value: 'yes', label: 'Active' },
              { value: 'no', label: 'Inactive (no new orders)' },
            ]}
          />
        </div>
        <TextInput
          label="Reason"
          required
          minLength={3}
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
          }}
        />
        {error ? <ErrorBanner message={error} /> : null}
        <div className="modal-footer">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
