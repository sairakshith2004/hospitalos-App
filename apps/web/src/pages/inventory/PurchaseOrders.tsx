import {
  locationListSchema,
  purchaseOrderListSchema,
  purchaseOrderSchema,
  stockItemListSchema,
  supplierListSchema,
  type PurchaseOrder,
} from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';
import { z } from 'zod';

import { api, messageOf } from '../../lib/api';
import { formatDateTime, formatPaise, humanize, parseRupeesToPaise } from '../../lib/format';
import { useApi } from '../../lib/useApi';
import { usePermissions } from '../../session/session';
import {
  Button,
  Card,
  ErrorBanner,
  PageHeader,
  SelectInput,
  Spinner,
  StatusBadge,
  TextInput,
  Toolbar,
} from '../../ui/core';
import { ConfirmDialog, Modal } from '../../ui/dialog';
import { DecisionButtons } from '../../ui/decide';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

/** Purchase requests → approval by someone else → goods receipt into batches. */
export default function PurchaseOrders() {
  const { can } = usePermissions();
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const [receiving, setReceiving] = useState<PurchaseOrder | null>(null);
  const [cancelling, setCancelling] = useState<PurchaseOrder | null>(null);
  const list = useApi(
    (s) =>
      api('/purchase-orders', purchaseOrderListSchema, {
        query: { status: status || undefined },
        signal: s,
      }),
    [status],
  );
  return (
    <>
      <PageHeader
        title="Purchase orders"
        subtitle="Requests are approved by a different person before goods can be received."
        actions={
          can('po:create') ? (
            <Button
              variant="primary"
              onClick={() => {
                setCreating(true);
              }}
            >
              New purchase request
            </Button>
          ) : undefined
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
            options={[
              'requested',
              'approved',
              'partially_received',
              'received',
              'rejected',
              'cancelled',
            ].map((s) => ({ value: s, label: humanize(s) }))}
          />
        </Toolbar>
        {list.state === 'error' ? (
          <ErrorBanner message={list.error} onRetry={list.reload} />
        ) : list.data === undefined ? (
          <Spinner />
        ) : (
          <DataTable
            caption="Purchase orders"
            searchText={(p) =>
              `${p.poNo} ${p.supplier.name} ${p.lines.map((l) => l.name).join(' ')}`
            }
            rows={list.data.items}
            rowKey={(p) => p.id}
            empty="No purchase orders."
            columns={[
              {
                key: 'no',
                header: 'PO',
                render: (p) => <span className="mono">{p.poNo}</span>,
                sortValue: (p) => p.poNo,
              },
              { key: 's', header: 'Supplier', render: (p) => p.supplier.name },
              { key: 'l', header: 'Deliver to', render: (p) => p.location.name },
              {
                key: 'i',
                header: 'Items',
                render: (p) =>
                  p.lines
                    .map((l) => `${l.name} ${String(l.qtyReceived)}/${String(l.qtyOrdered)}`)
                    .join('; '),
              },
              {
                key: 't',
                header: 'Value',
                align: 'right',
                render: (p) => formatPaise(p.totalPaise),
                sortValue: (p) => p.totalPaise,
              },
              {
                key: 'r',
                header: 'Requested',
                render: (p) => `${p.requestedBy}, ${formatDateTime(p.requestedAt)}`,
              },
              {
                key: 'st',
                header: 'Status',
                render: (p) => (
                  <>
                    <StatusBadge status={p.status} />
                    {p.decidedBy ? <span className="muted"> {p.decidedBy}</span> : null}
                  </>
                ),
              },
              {
                key: 'x',
                header: '',
                render: (p) => (
                  <div className="row-actions">
                    {p.status === 'requested' && can('po:approve') ? (
                      <DecisionButtons
                        label={`purchase order ${p.poNo}`}
                        onDecide={async (decision, note) => {
                          await api(`/purchase-orders/${p.id}/decision`, purchaseOrderSchema, {
                            method: 'POST',
                            body: { decision, ...(note ? { note } : {}) },
                          });
                          toast.success(
                            `Purchase order ${decision === 'approve' ? 'approved' : 'rejected'}.`,
                          );
                          list.reload();
                        }}
                      />
                    ) : null}
                    {(p.status === 'approved' || p.status === 'partially_received') &&
                    can('goods_receipt:create') ? (
                      <Button
                        variant="primary"
                        onClick={() => {
                          setReceiving(p);
                        }}
                      >
                        Receive goods
                      </Button>
                    ) : null}
                    {p.status === 'requested' && can('po:create') ? (
                      <Button
                        variant="ghost"
                        onClick={() => {
                          setCancelling(p);
                        }}
                      >
                        Cancel
                      </Button>
                    ) : null}
                  </div>
                ),
              },
            ]}
          />
        )}
      </Card>
      <NewPurchaseOrder
        open={creating}
        onClose={() => {
          setCreating(false);
        }}
        onSaved={() => {
          toast.success('Purchase request sent for approval.');
          list.reload();
        }}
      />
      <ReceiveDialog
        po={receiving}
        onClose={() => {
          setReceiving(null);
        }}
        onSaved={(grn) => {
          toast.success(`Goods received: ${grn}. Stock updated.`);
          list.reload();
        }}
      />
      <ConfirmDialog
        open={cancelling !== null}
        title="Cancel purchase request"
        message={cancelling?.poNo ?? ''}
        confirmLabel="Cancel request"
        danger
        requireReason
        onConfirm={async (reason) => {
          await api(`/purchase-orders/${cancelling?.id ?? ''}/cancel`, purchaseOrderSchema, {
            method: 'POST',
            body: { reason },
          });
          toast.success('Cancelled.');
          list.reload();
        }}
        onClose={() => {
          setCancelling(null);
        }}
      />
    </>
  );
}

type Line = { stockItemId: string; qty: string; cost: string };

function NewPurchaseOrder({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const suppliers = useApi((s) => api('/suppliers', supplierListSchema, { signal: s }), [], open);
  const locations = useApi((s) => api('/locations', locationListSchema, { signal: s }), [], open);
  const items = useApi((s) => api('/stock-items', stockItemListSchema, { signal: s }), [], open);
  const [supplierId, setSupplierId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Line[]>([{ stockItemId: '', qty: '', cost: '' }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const update = (i: number, patch: Partial<Line>) => {
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  };
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    const parsed = lines.map((l) => ({
      stockItemId: l.stockItemId,
      qty: Number(l.qty),
      unitCostPaise: parseRupeesToPaise(l.cost),
    }));
    if (
      parsed.some(
        (l) => !l.stockItemId || !Number.isInteger(l.qty) || l.qty < 1 || l.unitCostPaise === null,
      )
    ) {
      setError('Complete every line: item, quantity and unit cost in rupees.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api('/purchase-orders', purchaseOrderSchema, {
        method: 'POST',
        body: {
          supplierId,
          locationId,
          ...(notes.trim() ? { notes: notes.trim() } : {}),
          lines: parsed,
        },
      });
      setLines([{ stockItemId: '', qty: '', cost: '' }]);
      setNotes('');
      onSaved();
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  const itemOptions = (items.data?.items ?? [])
    .filter((i) => i.active)
    .map((i) => ({ value: i.id, label: `${i.name} (${i.sku})` }));
  return (
    <Modal open={open} title="New purchase request" onClose={onClose} wide>
      <form onSubmit={(e) => void submit(e)} className="stack">
        <div className="form-grid">
          <SelectInput
            label="Supplier"
            required
            placeholder="Select…"
            value={supplierId}
            onChange={(e) => {
              setSupplierId(e.target.value);
            }}
            options={(suppliers.data?.items ?? [])
              .filter((s) => s.active)
              .map((s) => ({ value: s.id, label: s.name }))}
          />
          <SelectInput
            label="Deliver to"
            required
            placeholder="Select…"
            value={locationId}
            onChange={(e) => {
              setLocationId(e.target.value);
            }}
            options={(locations.data?.items ?? [])
              .filter((l) => l.kind === 'store' || l.kind === 'pharmacy')
              .map((l) => ({ value: l.id, label: l.name }))}
          />
        </div>
        {lines.map((l, i) => (
          <div key={String(i)} className="form-grid form-grid-4">
            <SelectInput
              label={`Item ${String(i + 1)}`}
              placeholder="Select…"
              value={l.stockItemId}
              onChange={(e) => {
                update(i, { stockItemId: e.target.value });
              }}
              options={itemOptions}
            />
            <TextInput
              label="Quantity"
              type="number"
              min={1}
              value={l.qty}
              onChange={(e) => {
                update(i, { qty: e.target.value });
              }}
            />
            <TextInput
              label="Unit cost (₹)"
              inputMode="decimal"
              value={l.cost}
              onChange={(e) => {
                update(i, { cost: e.target.value });
              }}
            />
            {lines.length > 1 ? (
              <div className="form-actions">
                <Button
                  variant="ghost"
                  onClick={() => {
                    setLines((ls) => ls.filter((_, j) => j !== i));
                  }}
                >
                  Remove
                </Button>
              </div>
            ) : null}
          </div>
        ))}
        <div>
          <Button
            onClick={() => {
              setLines((ls) => [...ls, { stockItemId: '', qty: '', cost: '' }]);
            }}
          >
            Add line
          </Button>
        </div>
        <TextInput
          label="Notes"
          value={notes}
          onChange={(e) => {
            setNotes(e.target.value);
          }}
        />
        {error ? <ErrorBanner message={error} /> : null}
        <div className="modal-footer">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy} disabled={!supplierId || !locationId}>
            Send for approval
          </Button>
        </div>
      </form>
    </Modal>
  );
}

type Receipt = { qty: string; batchNo: string; expiry: string; price: string };

function ReceiveDialog({
  po,
  onClose,
  onSaved,
}: {
  po: PurchaseOrder | null;
  onClose: () => void;
  onSaved: (grn: string) => void;
}) {
  const [invoiceNo, setInvoiceNo] = useState('');
  const [rows, setRows] = useState<Record<string, Receipt>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rowOf = (id: string): Receipt =>
    rows[id] ?? { qty: '', batchNo: '', expiry: '', price: '' };
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (!po) return;
    const lines = po.lines
      .map((l) => ({ l, r: rowOf(l.id) }))
      .filter(({ r }) => Number(r.qty) > 0)
      .map(({ l, r }) => ({
        purchaseOrderLineId: l.id,
        qty: Number(r.qty),
        batchNo: r.batchNo.trim(),
        salePricePaise: parseRupeesToPaise(r.price) ?? -1,
        ...(r.expiry ? { expiryDate: r.expiry } : {}),
      }));
    if (lines.length === 0) {
      setError('Enter the received quantity for at least one line.');
      return;
    }
    if (lines.some((l) => !l.batchNo || l.salePricePaise < 0)) {
      setError('Each received line needs a batch number and a sale price.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = z.object({ grnNo: z.string() }).parse(
        await api(`/purchase-orders/${po.id}/receipts`, z.unknown(), {
          method: 'POST',
          body: { ...(invoiceNo.trim() ? { supplierInvoiceNo: invoiceNo.trim() } : {}), lines },
        }),
      );
      setRows({});
      onSaved(r.grnNo);
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={po !== null} title={`Receive goods — ${po?.poNo ?? ''}`} onClose={onClose} wide>
      {po ? (
        <form onSubmit={(e) => void submit(e)} className="stack">
          <TextInput
            label="Supplier invoice / delivery note no."
            value={invoiceNo}
            onChange={(e) => {
              setInvoiceNo(e.target.value);
            }}
          />
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Item</th>
                  <th scope="col">Remaining</th>
                  <th scope="col">Received now</th>
                  <th scope="col">Batch no.</th>
                  <th scope="col">Expiry (medicines)</th>
                  <th scope="col">Sale price (₹)</th>
                </tr>
              </thead>
              <tbody>
                {po.lines.map((l) => {
                  const r = rowOf(l.id);
                  const set = (patch: Partial<Receipt>) => {
                    setRows({ ...rows, [l.id]: { ...r, ...patch } });
                  };
                  const remaining = l.qtyOrdered - l.qtyReceived;
                  return (
                    <tr key={l.id}>
                      <td>{l.name}</td>
                      <td>{remaining}</td>
                      <td>
                        <input
                          aria-label={`Received quantity for ${l.name}`}
                          className="input input-sm"
                          type="number"
                          min={0}
                          max={remaining}
                          value={r.qty}
                          disabled={remaining === 0}
                          onChange={(e) => {
                            set({ qty: e.target.value });
                          }}
                        />
                      </td>
                      <td>
                        <input
                          aria-label={`Batch for ${l.name}`}
                          className="input input-sm"
                          value={r.batchNo}
                          onChange={(e) => {
                            set({ batchNo: e.target.value });
                          }}
                        />
                      </td>
                      <td>
                        <input
                          aria-label={`Expiry for ${l.name}`}
                          className="input"
                          type="date"
                          value={r.expiry}
                          onChange={(e) => {
                            set({ expiry: e.target.value });
                          }}
                        />
                      </td>
                      <td>
                        <input
                          aria-label={`Sale price for ${l.name}`}
                          className="input input-sm"
                          inputMode="decimal"
                          value={r.price}
                          onChange={(e) => {
                            set({ price: e.target.value });
                          }}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {error ? <ErrorBanner message={error} /> : null}
          <div className="modal-footer">
            <Button onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary" busy={busy}>
              Record goods receipt
            </Button>
          </div>
        </form>
      ) : null}
    </Modal>
  );
}
