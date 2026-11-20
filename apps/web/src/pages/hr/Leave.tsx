import { LEAVE_TYPES, leaveListSchema, leaveSchema } from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';
import { z } from 'zod';

import { api, messageOf } from '../../lib/api';
import { formatDate, humanize } from '../../lib/format';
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

export default function Leave() {
  const { can } = usePermissions();
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(false);
  const list = useApi(
    (s) => api('/hr/leave', leaveListSchema, { query: { status: status || undefined }, signal: s }),
    [status],
  );
  return (
    <>
      <PageHeader
        title={can('leave:approve') ? 'Leave requests' : 'My leave'}
        actions={
          can('leave:request') ? (
            <Button
              variant="primary"
              onClick={() => {
                setOpen(true);
              }}
            >
              Request leave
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
            options={['pending', 'approved', 'rejected', 'cancelled'].map((s) => ({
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
            caption="Leave"
            searchText={(l) => `${l.employeeName} ${l.departmentCode} ${l.leaveType}`}
            rows={list.data.items}
            rowKey={(l) => l.id}
            empty="No leave requests."
            columns={[
              {
                key: 'e',
                header: 'Employee',
                render: (l) => `${l.employeeName}${l.mine ? ' (you)' : ''}`,
              },
              { key: 't', header: 'Type', render: (l) => humanize(l.leaveType) },
              {
                key: 'd',
                header: 'Dates',
                render: (l) =>
                  `${formatDate(l.startDate)} – ${formatDate(l.endDate)} (${String(l.days)} d)`,
                sortValue: (l) => l.startDate,
              },
              { key: 'r', header: 'Reason', render: (l) => l.reason },
              {
                key: 's',
                header: 'Status',
                render: (l) => (
                  <>
                    {<StatusBadge status={l.status} />}
                    {l.decidedBy ? <span className="muted"> {l.decidedBy}</span> : null}
                  </>
                ),
              },
              {
                key: 'x',
                header: '',
                render: (l) => (
                  <div className="row-actions">
                    {l.status === 'pending' && can('leave:approve') && !l.mine ? (
                      <DecisionButtons
                        label="leave"
                        onDecide={async (decision, note) => {
                          await api(`/hr/leave/${l.id}/decision`, leaveSchema, {
                            method: 'POST',
                            body: { decision, ...(note ? { note } : {}) },
                          });
                          toast.success(
                            `Leave ${decision === 'approve' ? 'approved' : 'rejected'}.`,
                          );
                          list.reload();
                        }}
                      />
                    ) : null}
                    {l.status === 'pending' && l.mine ? (
                      <Button
                        variant="ghost"
                        onClick={() =>
                          void api(`/hr/leave/${l.id}/withdraw`, z.undefined(), { method: 'POST' })
                            .then(() => {
                              toast.success('Request withdrawn.');
                              list.reload();
                            })
                            .catch((err: unknown) => {
                              toast.error(messageOf(err));
                            })
                        }
                      >
                        Withdraw
                      </Button>
                    ) : null}
                  </div>
                ),
              },
            ]}
          />
        )}
      </Card>
      <RequestDialog
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        onSaved={() => {
          toast.success('Leave requested.');
          list.reload();
        }}
      />
    </>
  );
}

function RequestDialog({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [v, setV] = useState({ leaveType: 'casual', startDate: '', endDate: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/hr/leave', leaveSchema, {
        method: 'POST',
        body: { ...v, reason: v.reason.trim() },
      });
      setV({ leaveType: 'casual', startDate: '', endDate: '', reason: '' });
      onSaved();
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} title="Request leave" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="stack">
        <div className="form-grid">
          <SelectInput
            label="Type"
            value={v.leaveType}
            onChange={(e) => {
              setV({ ...v, leaveType: e.target.value });
            }}
            options={LEAVE_TYPES.map((t) => ({ value: t, label: humanize(t) }))}
          />
          <TextInput
            label="From"
            type="date"
            required
            value={v.startDate}
            onChange={(e) => {
              setV({ ...v, startDate: e.target.value });
            }}
          />
          <TextInput
            label="To"
            type="date"
            required
            min={v.startDate}
            value={v.endDate}
            onChange={(e) => {
              setV({ ...v, endDate: e.target.value });
            }}
          />
        </div>
        <TextInput
          label="Reason"
          required
          minLength={3}
          value={v.reason}
          onChange={(e) => {
            setV({ ...v, reason: e.target.value });
          }}
        />
        {error ? <ErrorBanner message={error} /> : null}
        <div className="modal-footer">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Request
          </Button>
        </div>
      </form>
    </Modal>
  );
}
