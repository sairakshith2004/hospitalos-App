import {
  dispensingSchema,
  medicineListSchema,
  prescriptionSchema,
  type Prescription,
} from '@hospitalos/contracts';
import { useState } from 'react';
import type { z } from 'zod';

import { api, ApiError, messageOf } from '../../lib/api';
import { formatDate, formatDateTime, formatPaise } from '../../lib/format';
import { Link } from '../../lib/router';
import { useApi } from '../../lib/useApi';
import { usePermissions } from '../../session/session';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  ErrorBanner,
  Notice,
  PageHeader,
  SelectInput,
  Spinner,
  StatusBadge,
} from '../../ui/core';
import { ConfirmDialog } from '../../ui/dialog';
import { useToast } from '../../ui/toast';

type Line = { qty: string; substitute: string };

/**
 * Dispensing. The server picks batches first-expiry-first-out, never uses expired or recalled
 * stock, never lets stock go negative, and records every movement in one transaction.
 */
export default function Dispense({ params }: { params: Record<string, string> }) {
  const id = params.id ?? '';
  const { can } = usePermissions();
  const toast = useToast();
  const rx = useApi((signal) => api(`/prescriptions/${id}`, prescriptionSchema, { signal }), [id]);
  const [lines, setLines] = useState<Record<string, Line>>({});
  const [nearExpiry, setNearExpiry] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<z.infer<typeof dispensingSchema> | null>(null);
  const [confirm, setConfirm] = useState<'close' | 'cancel' | null>(null);

  if (rx.state === 'error') return <ErrorBanner message={rx.error} onRetry={rx.reload} />;
  if (rx.data === undefined) return <Spinner />;
  const p = rx.data;
  const open = p.status === 'issued' || p.status === 'partially_dispensed';
  const canDispense = can('prescription:dispense') && open && !p.expired;

  const lineOf = (itemId: string, remaining: number): Line =>
    lines[itemId] ?? { qty: String(remaining), substitute: '' };
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = p.items
        .map((it) => ({ it, l: lineOf(it.id, it.qtyPrescribed - it.qtyDispensed) }))
        .filter(({ l }) => Number(l.qty) > 0)
        .map(({ it, l }) => ({
          prescriptionItemId: it.id,
          qty: Number(l.qty),
          acknowledgeNearExpiry: nearExpiry,
          ...(l.substitute ? { substituteStockItemId: l.substitute } : {}),
        }));
      const d = await api(`/prescriptions/${p.id}/dispense`, dispensingSchema, {
        method: 'POST',
        idempotent: true,
        body: { lines: body },
      });
      setResult(d);
      setLines({});
      toast.success(`Dispensed ${d.dispenseNo}. Stock and the invoice were updated.`);
      rx.reload();
    } catch (err) {
      if (err instanceof ApiError && /expir/i.test(err.message)) setNearExpiry(false);
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title={`Prescription ${p.rxNo}`}
        subtitle={
          <>
            <StatusBadge status={p.status} /> Issued {formatDateTime(p.issuedAt)} by {p.doctorName}
          </>
        }
        actions={
          <>
            {can('prescription:close') && p.status === 'partially_dispensed' ? (
              <Button
                onClick={() => {
                  setConfirm('close');
                }}
              >
                Close (rest not supplied)
              </Button>
            ) : null}
            {can('prescription:cancel') && p.status === 'issued' ? (
              <Button
                variant="ghost"
                onClick={() => {
                  setConfirm('cancel');
                }}
              >
                Cancel prescription
              </Button>
            ) : null}
          </>
        }
      />
      <Card>
        <p>
          <Link to={`/patients/${p.patient.id}`}>
            <strong>{p.patient.name}</strong>
          </Link>{' '}
          <span className="mono">{p.patient.mrn}</span> · valid until {formatDate(p.validUntil)}
          {p.expired ? <Badge tone="danger">Expired — cannot be dispensed</Badge> : null}
        </p>
        {p.allergies.length > 0 ? (
          <Notice tone="danger">
            Recorded allergies:{' '}
            {p.allergies.map((a) => `${a.substance} (${a.severity})`).join(', ')}
          </Notice>
        ) : null}
      </Card>
      <Card title="Items">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Medicine</th>
                <th scope="col">Directions</th>
                <th scope="col">Prescribed</th>
                <th scope="col">Dispensed</th>
                {canDispense ? (
                  <>
                    <th scope="col">Dispense now</th>
                    <th scope="col">Substitute</th>
                  </>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {p.items.map((it) => {
                const remaining = it.qtyPrescribed - it.qtyDispensed;
                const l = lineOf(it.id, remaining);
                return (
                  <tr key={it.id}>
                    <td>
                      <strong>{it.medicineName}</strong>
                      {it.allergyAcknowledged ? (
                        <>
                          {' '}
                          <Badge tone="danger">Allergy acknowledged by doctor</Badge>
                        </>
                      ) : null}
                    </td>
                    <td>
                      {it.dose}, {it.frequency}, {it.route}
                      {it.durationDays ? `, ${String(it.durationDays)} days` : ''}
                      {it.instructions ? <div className="muted">{it.instructions}</div> : null}
                    </td>
                    <td>{it.qtyPrescribed}</td>
                    <td>{it.qtyDispensed}</td>
                    {canDispense ? (
                      <>
                        <td>
                          <label className="sr-only" htmlFor={`q-${it.id}`}>
                            Quantity to dispense for {it.medicineName}
                          </label>
                          <input
                            id={`q-${it.id}`}
                            className="input input-sm"
                            type="number"
                            min={0}
                            max={remaining}
                            value={remaining === 0 ? '0' : l.qty}
                            disabled={remaining === 0}
                            onChange={(e) => {
                              setLines({ ...lines, [it.id]: { ...l, qty: e.target.value } });
                            }}
                          />
                        </td>
                        <td>
                          {it.substitutionAllowed && can('dispense:substitute') && remaining > 0 ? (
                            <SubstitutePicker
                              item={it}
                              value={l.substitute}
                              onChange={(v) => {
                                setLines({ ...lines, [it.id]: { ...l, substitute: v } });
                              }}
                            />
                          ) : (
                            <span className="muted">
                              {it.substitutionAllowed ? 'Allowed' : 'Not allowed'}
                            </span>
                          )}
                        </td>
                      </>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {canDispense ? (
          <div className="stack">
            <Checkbox
              label="I have checked the batch expiry dates; dispensing from a batch close to expiry is acceptable."
              checked={nearExpiry}
              onChange={(e) => {
                setNearExpiry(e.target.checked);
              }}
            />
            {error ? <ErrorBanner message={error} /> : null}
            <div className="form-actions">
              <Button variant="primary" busy={busy} onClick={() => void submit()}>
                Dispense
              </Button>
            </div>
          </div>
        ) : null}
      </Card>
      {result ? (
        <Card title={`Dispensed ${result.dispenseNo}`}>
          <ul className="plain-list">
            {result.lines.map((l) => {
              const item = p.items.find((i) => i.id === l.prescriptionItemId);
              return (
                <li key={`${l.prescriptionItemId}-${l.batchNo}`}>
                  {item?.medicineName ?? 'Item'}: {l.qty} from batch{' '}
                  <span className="mono">{l.batchNo}</span> (expires {formatDate(l.expiryDate)}) at{' '}
                  {formatPaise(l.unitPricePaise)} each
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}
      <ConfirmDialog
        open={confirm !== null}
        title={confirm === 'close' ? 'Close prescription' : 'Cancel prescription'}
        message={
          confirm === 'close'
            ? 'The remaining quantity will not be supplied from this prescription.'
            : 'Nothing has been dispensed. The prescription is withdrawn.'
        }
        confirmLabel={confirm === 'close' ? 'Close' : 'Cancel prescription'}
        danger
        requireReason
        onConfirm={async (reason) => {
          await api(
            `/prescriptions/${p.id}/${confirm === 'close' ? 'close' : 'cancel'}`,
            prescriptionSchema,
            { method: 'POST', body: { reason } },
          );
          toast.success(confirm === 'close' ? 'Prescription closed.' : 'Prescription cancelled.');
          rx.reload();
        }}
        onClose={() => {
          setConfirm(null);
        }}
      />
    </>
  );
}

function SubstitutePicker({
  item,
  value,
  onChange,
}: {
  item: Prescription['items'][number];
  value: string;
  onChange: (v: string) => void;
}) {
  const ingredient = item.medicineName.split(' ')[0] ?? item.medicineName;
  const options = useApi(
    (signal) => api('/medicines', medicineListSchema, { query: { q: ingredient }, signal }),
    [ingredient],
    ingredient.length >= 2,
  );
  return (
    <SelectInput
      label="Substitute"
      placeholder="As prescribed"
      value={value}
      onChange={(e) => {
        onChange(e.target.value);
      }}
      options={(options.data?.items ?? [])
        .filter((m) => m.stockItemId !== item.stockItemId && m.availableQty > 0)
        .map((m) => ({
          value: m.stockItemId,
          label: `${m.brandName} (${String(m.availableQty)} in stock)`,
        }))}
    />
  );
}
