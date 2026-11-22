import { invoiceSchema, receiptSchema } from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';

import { api, messageOf } from '../../lib/api';
import { formatDateTime, formatPaise, humanize, parseRupeesToPaise } from '../../lib/format';
import { Link } from '../../lib/router';
import { useApi } from '../../lib/useApi';
import { usePermissions } from '../../session/session';
import {
  Button,
  Card,
  DetailList,
  ErrorBanner,
  Notice,
  PageHeader,
  SelectInput,
  Spinner,
  StatusBadge,
  TextInput,
} from '../../ui/core';
import { ConfirmDialog } from '../../ui/dialog';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

import { InvoiceAdjustments } from './InvoiceAdjustments';

export default function Invoice({ params }: { params: Record<string, string> }) {
  const id = params.id ?? '';
  const { can } = usePermissions();
  const toast = useToast();
  const inv = useApi((signal) => api(`/invoices/${id}`, invoiceSchema, { signal }), [id]);
  const [issuing, setIssuing] = useState(false);
  if (inv.state === 'error') return <ErrorBanner message={inv.error} onRetry={inv.reload} />;
  if (inv.data === undefined) return <Spinner />;
  const i = inv.data;
  const payable =
    (i.status === 'issued' || i.status === 'partially_paid') && i.collectablePaise > 0;
  return (
    <>
      <PageHeader
        title={i.invoiceNo ? `Invoice ${i.invoiceNo}` : 'Draft invoice'}
        subtitle={
          <>
            <StatusBadge status={i.status} /> {i.patient.name} ·{' '}
            <span className="mono">{i.patient.mrn}</span>
          </>
        }
        actions={
          can('invoice:issue') && i.status === 'draft' ? (
            <Button
              variant="primary"
              onClick={() => {
                setIssuing(true);
              }}
            >
              Issue invoice
            </Button>
          ) : undefined
        }
      />
      <div className="grid-2">
        <Card title="Charges">
          <DataTable
            rows={i.lines}
            rowKey={(l) => l.id}
            empty="No charges yet."
            columns={[
              {
                key: 'd',
                header: 'Description',
                render: (l) => (
                  <>
                    {l.description}
                    {!l.isActive ? (
                      <div className="muted">Removed: {l.deactivationReason ?? ''}</div>
                    ) : null}
                  </>
                ),
              },
              { key: 's', header: 'Source', render: (l) => humanize(l.sourceType) },
              { key: 'q', header: 'Qty', align: 'right', render: (l) => l.qty },
              {
                key: 'u',
                header: 'Unit price',
                align: 'right',
                render: (l) => formatPaise(l.unitPricePaise),
              },
              {
                key: 't',
                header: 'Amount',
                align: 'right',
                render: (l) =>
                  l.isActive ? (
                    formatPaise(l.lineTotalPaise)
                  ) : (
                    <s>{formatPaise(l.lineTotalPaise)}</s>
                  ),
              },
            ]}
          />
        </Card>
        <Card title="Summary">
          <DetailList
            items={[
              ['Subtotal', formatPaise(i.subtotalPaise)],
              ['Discount', formatPaise(i.discountPaise)],
              ['Tax', formatPaise(i.taxPaise)],
              ['Total', <strong key="t">{formatPaise(i.totalPaise)}</strong>],
              ['Paid', formatPaise(i.paidPaise)],
              ['Pending corrections', formatPaise(i.pendingCorrectionsPaise)],
              ['Credited (corrections)', formatPaise(i.creditedPaise ?? 0)],
              ['Refunded', formatPaise(i.refundedPaise ?? 0)],
              ['Collectable now', <strong key="c">{formatPaise(i.collectablePaise)}</strong>],
              ['Issued', formatDateTime(i.issuedAt)],
            ]}
          />
          {i.status === 'draft' ? (
            <Notice>
              Draft invoices update automatically as services are added. Issue the invoice to
              collect payment.
            </Notice>
          ) : null}
          {payable && can('payment:record') ? (
            <PaymentForm
              invoiceId={i.id}
              collectable={i.collectablePaise}
              onPaid={() => {
                inv.reload();
              }}
            />
          ) : null}
        </Card>
      </div>
      <InvoiceAdjustments invoice={i} onChanged={inv.reload} />
      <Card title="Payments and receipts">
        <DataTable
          rows={i.payments}
          rowKey={(p) => p.id}
          empty="No payments yet."
          columns={[
            {
              key: 'r',
              header: 'Receipt',
              render: (p) => (
                <Link to={`/billing/receipts/${p.id}`} className="mono">
                  {p.receiptNo}
                </Link>
              ),
            },
            { key: 'at', header: 'Received', render: (p) => formatDateTime(p.receivedAt) },
            { key: 'm', header: 'Method', render: (p) => p.method.toUpperCase() },
            {
              key: 'a',
              header: 'Amount',
              align: 'right',
              render: (p) => formatPaise(p.amountPaise),
            },
          ]}
        />
      </Card>
      {i.corrections.length > 0 ? (
        <Card title="Corrections">
          <ul className="plain-list">
            {i.corrections.map((c) => (
              <li key={c.id}>
                {formatPaise(c.amountPaise)} — {c.reason} ({humanize(c.origin)},{' '}
                {humanize(c.status)}){c.refundMayBeDue ? ' · refund may be due' : ''}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      <ConfirmDialog
        open={issuing}
        title="Issue invoice"
        message={`Total ${formatPaise(i.totalPaise)}. After issuing, charges can only be changed through Finance corrections.`}
        confirmLabel="Issue"
        onConfirm={async () => {
          await api(`/invoices/${i.id}/issue`, invoiceSchema, { method: 'POST' });
          toast.success('Invoice issued.');
          inv.reload();
        }}
        onClose={() => {
          setIssuing(false);
        }}
      />
    </>
  );
}

function PaymentForm({
  invoiceId,
  collectable,
  onPaid,
}: {
  invoiceId: string;
  collectable: number;
  onPaid: () => void;
}) {
  const toast = useToast();
  const [amount, setAmount] = useState(
    `${String(Math.trunc(collectable / 100))}.${String(collectable % 100).padStart(2, '0')}`,
  );
  const [method, setMethod] = useState('cash');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    const paise = parseRupeesToPaise(amount);
    if (paise === null || paise <= 0) {
      setError('Enter an amount in rupees, e.g. 500 or 500.50.');
      return;
    }
    if (paise > collectable) {
      setError(`The most that can be collected now is ${formatPaise(collectable)}.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await api(`/invoices/${invoiceId}/payments`, receiptSchema, {
        method: 'POST',
        idempotent: true,
        body: {
          amountPaise: paise,
          method,
          ...(reference.trim() ? { reference: reference.trim() } : {}),
        },
      });
      toast.success(
        `Payment recorded: receipt ${r.receiptNo}. Balance ${formatPaise(r.balancePaise)}.`,
      );
      setReference('');
      onPaid();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="stack payment-form">
      <h3>Record payment</h3>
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
        <SelectInput
          label="Method"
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
        {method !== 'cash' ? (
          <TextInput
            label="Reference (card slip / UPI ID / UTR)"
            maxLength={80}
            value={reference}
            onChange={(e) => {
              setReference(e.target.value);
            }}
          />
        ) : null}
      </div>
      {error ? <ErrorBanner message={error} /> : null}
      <Button type="submit" variant="primary" busy={busy}>
        Record payment
      </Button>
    </form>
  );
}
