import { EXPENSE_CATEGORIES, expenseListSchema, expenseSchema } from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';
import { z } from 'zod';

import { api, messageOf } from '../../lib/api';
import {
  addDays,
  formatDate,
  formatPaise,
  hospitalToday,
  humanize,
  parseRupeesToPaise,
} from '../../lib/format';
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
import { DecisionButtons } from '../../ui/decide';
import { Modal } from '../../ui/dialog';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

export default function Expenses() {
  const { can } = usePermissions();
  const toast = useToast();
  const today = hospitalToday();
  const [from, setFrom] = useState(addDays(today, -30));
  const [to, setTo] = useState(today);
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(false);
  const list = useApi(
    (s) =>
      api('/expenses', expenseListSchema, {
        query: { from, to, status: status || undefined },
        signal: s,
      }),
    [from, to, status],
  );
  const total = (list.data?.items ?? [])
    .filter((x) => x.status === 'approved')
    .reduce((sum, x) => sum + x.amountPaise, 0);
  return (
    <>
      <PageHeader
        title="Expenses"
        subtitle={`Approved in range: ${formatPaise(total)}`}
        actions={
          can('expense:create') ? (
            <Button
              variant="primary"
              onClick={() => {
                setOpen(true);
              }}
            >
              Record expense
            </Button>
          ) : undefined
        }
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
          <SelectInput
            label="Status"
            placeholder="All"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
            }}
            options={['submitted', 'approved', 'rejected'].map((s) => ({
              value: s,
              label: humanize(s),
            }))}
          />
        </Toolbar>
        {list.state === 'error' ? (
          <ErrorBanner message={list.error} onRetry={list.reload} />
        ) : list.data === undefined ? (
          <Spinner />
        ) : (
          <DataTable
            caption="Expenses"
            searchText={(x) => `${x.description} ${x.vendor ?? ''} ${x.category}`}
            rows={list.data.items}
            rowKey={(x) => x.id}
            empty="No expenses in this range."
            columns={[
              {
                key: 'd',
                header: 'Date',
                render: (x) => formatDate(x.expenseDate),
                sortValue: (x) => x.expenseDate,
              },
              {
                key: 'c',
                header: 'Category',
                render: (x) => humanize(x.category),
                sortValue: (x) => x.category,
              },
              { key: 'desc', header: 'Description', render: (x) => x.description },
              { key: 'v', header: 'Vendor', render: (x) => x.vendor ?? '—' },
              {
                key: 'a',
                header: 'Amount',
                align: 'right',
                render: (x) => formatPaise(x.amountPaise),
                sortValue: (x) => x.amountPaise,
              },
              { key: 'by', header: 'Submitted by', render: (x) => x.submittedBy },
              {
                key: 's',
                header: 'Status',
                render: (x) => (
                  <>
                    <StatusBadge status={x.status} />
                    {x.decidedBy ? <span className="muted"> {x.decidedBy}</span> : null}
                  </>
                ),
              },
              {
                key: 'x',
                header: '',
                render: (x) =>
                  x.status === 'submitted' && can('expense:approve') ? (
                    <DecisionButtons
                      label="expense"
                      onDecide={async (decision, note) => {
                        await api(`/expenses/${x.id}/decision`, expenseSchema, {
                          method: 'POST',
                          body: { decision, ...(note ? { note } : {}) },
                        });
                        toast.success(
                          `Expense ${decision === 'approve' ? 'approved' : 'rejected'}.`,
                        );
                        list.reload();
                      }}
                    />
                  ) : null,
              },
            ]}
          />
        )}
      </Card>
      <ExpenseDialog
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        onSaved={() => {
          toast.success('Expense submitted for approval.');
          list.reload();
        }}
      />
    </>
  );
}

function ExpenseDialog({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [v, setV] = useState({
    expenseDate: hospitalToday(),
    category: 'utilities',
    description: '',
    vendor: '',
    amount: '',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    const paise = parseRupeesToPaise(v.amount);
    if (paise === null || paise <= 0) {
      setError('Enter the amount in rupees.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api('/expenses', z.unknown(), {
        method: 'POST',
        body: {
          expenseDate: v.expenseDate,
          category: v.category,
          description: v.description.trim(),
          amountPaise: paise,
          ...(v.vendor.trim() ? { vendor: v.vendor.trim() } : {}),
        },
      });
      setV({ ...v, description: '', vendor: '', amount: '' });
      onSaved();
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} title="Record expense" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="stack">
        <div className="form-grid">
          <TextInput
            label="Date"
            type="date"
            required
            value={v.expenseDate}
            onChange={(e) => {
              setV({ ...v, expenseDate: e.target.value });
            }}
          />
          <SelectInput
            label="Category"
            value={v.category}
            onChange={(e) => {
              setV({ ...v, category: e.target.value });
            }}
            options={EXPENSE_CATEGORIES.map((c) => ({ value: c, label: humanize(c) }))}
          />
          <TextInput
            label="Amount (₹)"
            required
            inputMode="decimal"
            value={v.amount}
            onChange={(e) => {
              setV({ ...v, amount: e.target.value });
            }}
          />
          <TextInput
            label="Vendor"
            value={v.vendor}
            onChange={(e) => {
              setV({ ...v, vendor: e.target.value });
            }}
          />
        </div>
        <TextInput
          label="Description"
          required
          minLength={3}
          value={v.description}
          onChange={(e) => {
            setV({ ...v, description: e.target.value });
          }}
        />
        {error ? <ErrorBanner message={error} /> : null}
        <div className="modal-footer">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Submit for approval
          </Button>
        </div>
      </form>
    </Modal>
  );
}
