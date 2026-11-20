import { employeeListSchema, payrollListSchema } from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';
import { z } from 'zod';

import { api, messageOf } from '../../lib/api';
import { formatPaise, hospitalToday, parseRupeesToPaise } from '../../lib/format';
import { useApi } from '../../lib/useApi';
import {
  Button,
  Card,
  ErrorBanner,
  Notice,
  PageHeader,
  SelectInput,
  Spinner,
  StatusBadge,
  TextInput,
  Toolbar,
} from '../../ui/core';
import { ConfirmDialog } from '../../ui/dialog';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

/** Monthly payroll records (summaries for accounting; no bank transfers are made by HospitalOS). */
export default function Payroll() {
  const toast = useToast();
  const [month, setMonth] = useState(hospitalToday().slice(0, 7));
  const list = useApi(
    (s) => api('/hr/payroll', payrollListSchema, { query: { month }, signal: s }),
    [month],
  );
  const employees = useApi((s) => api('/hr/employees', employeeListSchema, { signal: s }), []);
  const [v, setV] = useState({ employeeId: '', gross: '', deductions: '', note: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [finalizing, setFinalizing] = useState(false);
  const save = async (e: SyntheticEvent) => {
    e.preventDefault();
    const gross = parseRupeesToPaise(v.gross);
    const ded = v.deductions ? parseRupeesToPaise(v.deductions) : 0;
    if (gross === null || ded === null) {
      setError('Enter amounts in rupees.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api('/hr/payroll', payrollListSchema, {
        method: 'PUT',
        body: {
          employeeId: v.employeeId,
          periodMonth: month,
          grossPaise: gross,
          deductionsPaise: ded,
          ...(v.note ? { note: v.note } : {}),
        },
      });
      setV({ employeeId: '', gross: '', deductions: '', note: '' });
      list.reload();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  const drafts = (list.data?.items ?? []).filter((p) => p.status === 'draft').length;
  return (
    <>
      <PageHeader
        title="Payroll records"
        subtitle="Draft records can be corrected; finalized months are frozen."
        actions={
          drafts > 0 ? (
            <Button
              variant="primary"
              onClick={() => {
                setFinalizing(true);
              }}
            >
              Finalize {month}
            </Button>
          ) : undefined
        }
      />
      <Card>
        <Toolbar>
          <TextInput
            label="Month"
            type="month"
            value={month}
            onChange={(e) => {
              if (e.target.value) setMonth(e.target.value);
            }}
          />
        </Toolbar>
        {list.state === 'error' ? (
          <ErrorBanner message={list.error} onRetry={list.reload} />
        ) : list.data === undefined ? (
          <Spinner />
        ) : (
          <>
            <DataTable
              rows={list.data.items}
              rowKey={(p) => p.id}
              empty="No payroll records for this month."
              columns={[
                {
                  key: 'n',
                  header: 'Employee',
                  render: (p) => `${p.employeeName} (${p.employeeNo})`,
                  sortValue: (p) => p.employeeName,
                },
                {
                  key: 'g',
                  header: 'Gross',
                  align: 'right',
                  render: (p) => formatPaise(p.grossPaise),
                },
                {
                  key: 'd',
                  header: 'Deductions',
                  align: 'right',
                  render: (p) => formatPaise(p.deductionsPaise),
                },
                {
                  key: 'net',
                  header: 'Net',
                  align: 'right',
                  render: (p) => <strong>{formatPaise(p.netPaise)}</strong>,
                },
                {
                  key: 's',
                  header: 'Status',
                  render: (p) => (
                    <StatusBadge
                      status={p.status === 'finalized' ? 'closed' : 'draft'}
                      label={p.status}
                    />
                  ),
                },
              ]}
            />
            <p>
              <strong>Totals:</strong> gross {formatPaise(list.data.totals.grossPaise)} · deductions{' '}
              {formatPaise(list.data.totals.deductionsPaise)} · net{' '}
              {formatPaise(list.data.totals.netPaise)}
            </p>
          </>
        )}
      </Card>
      <Card title={`Add or correct a draft record for ${month}`}>
        <form onSubmit={(e) => void save(e)} className="form-grid">
          <SelectInput
            label="Employee"
            required
            placeholder="Select…"
            value={v.employeeId}
            onChange={(e) => {
              setV({ ...v, employeeId: e.target.value });
            }}
            options={(employees.data?.items ?? [])
              .filter((x) => x.employmentStatus !== 'exited')
              .map((x) => ({ value: x.id, label: `${x.fullName} (${x.employeeNo})` }))}
          />
          <TextInput
            label="Gross (₹)"
            required
            inputMode="decimal"
            value={v.gross}
            onChange={(e) => {
              setV({ ...v, gross: e.target.value });
            }}
          />
          <TextInput
            label="Deductions (₹)"
            inputMode="decimal"
            value={v.deductions}
            onChange={(e) => {
              setV({ ...v, deductions: e.target.value });
            }}
          />
          <TextInput
            label="Note"
            value={v.note}
            onChange={(e) => {
              setV({ ...v, note: e.target.value });
            }}
          />
          {error ? <ErrorBanner message={error} /> : null}
          <div className="form-actions">
            <Button type="submit" variant="primary" busy={busy} disabled={!v.employeeId}>
              Save draft
            </Button>
          </div>
        </form>
        <Notice>Salary data is visible only to payroll managers.</Notice>
      </Card>
      <ConfirmDialog
        open={finalizing}
        title={`Finalize payroll for ${month}`}
        message={`${String(drafts)} draft record(s) become final and can no longer be changed.`}
        confirmLabel="Finalize"
        onConfirm={async () => {
          await api(`/hr/payroll/${month}/finalize`, z.unknown(), { method: 'POST' });
          toast.success('Payroll finalized.');
          list.reload();
        }}
        onClose={() => {
          setFinalizing(false);
        }}
      />
    </>
  );
}
