import { discountListSchema, refundListSchema, type Invoice } from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';
import { z } from 'zod';

import { api, messageOf } from '../../lib/api';
import { formatDateTime, formatPaise, parseRupeesToPaise } from '../../lib/format';
import { useApi } from '../../lib/useApi';
import { usePermissions } from '../../session/session';
import {
  Button,
  Card,
  ErrorBanner,
  Notice,
  SelectInput,
  StatusBadge,
  TextInput,
} from '../../ui/core';
import { ConfirmDialog, Modal } from '../../ui/dialog';
import { useToast } from '../../ui/toast';

/**
 * Discount (draft invoices, approved by someone else), refund (up to what was paid, approved by
 * someone else) and void (issued, unpaid). The server enforces every rule; this only offers the
 * actions that can apply.
 */
export function InvoiceAdjustments({
  invoice,
  onChanged,
}: {
  invoice: Invoice;
  onChanged: () => void;
}) {
  const { can, canAny } = usePermissions();
  const toast = useToast();
  const [dialog, setDialog] = useState<'discount' | 'refund' | null>(null);
  const [voiding, setVoiding] = useState(false);
  const discounts = useApi(
    (s) => api('/discounts', discountListSchema, { signal: s }),
    [invoice.id, invoice.discountPaise],
    canAny(['discount:apply', 'discount:approve']),
  );
  const refunds = useApi(
    (s) => api('/refunds', refundListSchema, { signal: s }),
    [invoice.id, invoice.refundedPaise],
    canAny(['refund:request', 'refund:approve']),
  );
  const mineD = (discounts.data?.items ?? []).filter((d) => d.invoiceId === invoice.id);
  const mineR = (refunds.data?.items ?? []).filter((r) => r.invoiceId === invoice.id);
  const refundable =
    invoice.paidPaise -
    (invoice.refundedPaise ?? 0) -
    mineR.filter((r) => r.status === 'requested').reduce((s, r) => s + r.amountPaise, 0);

  const canDiscount =
    can('discount:apply') &&
    invoice.status === 'draft' &&
    !mineD.some((d) => d.status === 'pending');
  const canRefund = can('refund:request') && refundable > 0;
  const canVoid = can('invoice:void') && invoice.status === 'issued' && invoice.paidPaise === 0;
  if (
    !canDiscount &&
    !canRefund &&
    !canVoid &&
    mineD.length === 0 &&
    mineR.length === 0 &&
    !invoice.voidReason
  )
    return null;

  return (
    <Card
      title="Adjustments"
      actions={
        <>
          {canDiscount ? (
            <Button
              onClick={() => {
                setDialog('discount');
              }}
            >
              Request discount
            </Button>
          ) : null}
          {canRefund ? (
            <Button
              onClick={() => {
                setDialog('refund');
              }}
            >
              Request refund
            </Button>
          ) : null}
          {canVoid ? (
            <Button
              variant="danger"
              onClick={() => {
                setVoiding(true);
              }}
            >
              Void invoice
            </Button>
          ) : null}
        </>
      }
    >
      {invoice.voidReason ? <Notice tone="warning">Voided: {invoice.voidReason}</Notice> : null}
      {(invoice.refundedPaise ?? 0) > 0 ? (
        <p>
          Refunded so far: <strong>{formatPaise(invoice.refundedPaise ?? 0)}</strong>
        </p>
      ) : null}
      {mineD.length + mineR.length === 0 ? (
        <p className="muted">No discounts or refunds on this invoice.</p>
      ) : (
        <ul className="plain-list">
          {mineD.map((d) => (
            <li key={d.id}>
              Discount {formatPaise(d.amountPaise)} — {d.reason} · <StatusBadge status={d.status} />{' '}
              requested by {d.requestedBy} {formatDateTime(d.requestedAt)}
              {d.decidedBy ? `, decided by ${d.decidedBy}` : ''}
            </li>
          ))}
          {mineR.map((r) => (
            <li key={r.id}>
              Refund {formatPaise(r.amountPaise)} ({r.method.toUpperCase()}) — {r.reason} ·{' '}
              <StatusBadge status={r.status} />
              {r.refundNo ? <span className="mono"> {r.refundNo}</span> : null} requested by{' '}
              {r.requestedBy}
              {r.decidedBy ? `, decided by ${r.decidedBy}` : ''}
            </li>
          ))}
        </ul>
      )}
      <AmountDialog
        open={dialog !== null}
        kind={dialog ?? 'discount'}
        max={dialog === 'refund' ? refundable : invoice.subtotalPaise - invoice.discountPaise}
        invoiceId={invoice.id}
        onClose={() => {
          setDialog(null);
        }}
        onSaved={() => {
          toast.success(
            dialog === 'refund'
              ? 'Refund requested. Another person with refund approval must approve it.'
              : 'Discount requested. Another person must approve it.',
          );
          discounts.reload();
          refunds.reload();
          onChanged();
        }}
      />
      <ConfirmDialog
        open={voiding}
        title="Void invoice"
        message="The invoice is cancelled and kept for the record. This cannot be undone."
        confirmLabel="Void invoice"
        danger
        requireReason
        onConfirm={async (reason) => {
          await api(`/invoices/${invoice.id}/void`, z.undefined(), {
            method: 'POST',
            body: { reason },
          });
          toast.success('Invoice voided.');
          onChanged();
        }}
        onClose={() => {
          setVoiding(false);
        }}
      />
    </Card>
  );
}

function AmountDialog({
  open,
  kind,
  max,
  invoiceId,
  onClose,
  onSaved,
}: {
  open: boolean;
  kind: 'discount' | 'refund';
  max: number;
  invoiceId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('cash');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    const paise = parseRupeesToPaise(amount);
    if (paise === null || paise <= 0) {
      setError('Enter an amount in rupees.');
      return;
    }
    if (paise > max) {
      setError(`At most ${formatPaise(max)}.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api(
        `/invoices/${invoiceId}/${kind === 'discount' ? 'discounts' : 'refunds'}`,
        z.unknown(),
        {
          method: 'POST',
          body: {
            amountPaise: paise,
            reason: reason.trim(),
            ...(kind === 'refund' ? { method } : {}),
          },
        },
      );
      setAmount('');
      setReason('');
      onSaved();
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      title={kind === 'discount' ? 'Request discount' : 'Request refund'}
      onClose={onClose}
    >
      <form onSubmit={(e) => void submit(e)} className="stack">
        <p>Maximum: {formatPaise(max)}</p>
        <div className="form-grid">
          <TextInput
            label="Amount (₹)"
            inputMode="decimal"
            required
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
            }}
          />
          {kind === 'refund' ? (
            <SelectInput
              label="Refund method"
              value={method}
              onChange={(e) => {
                setMethod(e.target.value);
              }}
              options={[
                { value: 'cash', label: 'Cash' },
                { value: 'card', label: 'Card' },
                { value: 'upi', label: 'UPI' },
                { value: 'bank', label: 'Bank transfer' },
              ]}
            />
          ) : null}
        </div>
        <TextInput
          label="Reason (kept in the audit trail)"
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
            Send for approval
          </Button>
        </div>
      </form>
    </Modal>
  );
}
