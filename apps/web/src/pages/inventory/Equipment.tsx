import {
  departmentListSchema,
  equipmentDetailSchema,
  equipmentListSchema,
} from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';

import { api, messageOf } from '../../lib/api';
import {
  formatDate,
  formatDateTime,
  formatPaise,
  hospitalToday,
  humanize,
  parseRupeesToPaise,
} from '../../lib/format';
import { useApi } from '../../lib/useApi';
import { usePermissions } from '../../session/session';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  PageHeader,
  SelectInput,
  Spinner,
  StatusBadge,
  TextArea,
  TextInput,
} from '../../ui/core';
import { Modal } from '../../ui/dialog';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

export default function Equipment() {
  const { can } = usePermissions();
  const toast = useToast();
  const list = useApi((s) => api('/equipment', equipmentListSchema, { signal: s }), []);
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHeader
        title="Equipment"
        subtitle="Assets, where they are, and their maintenance history."
        actions={
          can('equipment:manage') ? (
            <Button
              variant="primary"
              onClick={() => {
                setCreating(true);
              }}
            >
              Register equipment
            </Button>
          ) : undefined
        }
      />
      <div className="grid-2">
        <Card>
          {list.state === 'error' ? (
            <ErrorBanner message={list.error} onRetry={list.reload} />
          ) : list.data === undefined ? (
            <Spinner />
          ) : (
            <DataTable
              caption="Equipment"
              searchText={(e) => `${e.assetTag} ${e.name} ${e.category} ${e.departmentName ?? ''}`}
              rows={list.data.items}
              rowKey={(e) => e.id}
              empty="No equipment registered."
              onRowClick={(e) => {
                setSelected(e.id);
              }}
              columns={[
                {
                  key: 't',
                  header: 'Asset',
                  render: (e) => <span className="mono">{e.assetTag}</span>,
                },
                { key: 'n', header: 'Name', render: (e) => e.name, sortValue: (e) => e.name },
                { key: 'd', header: 'Department', render: (e) => e.departmentName ?? '—' },
                {
                  key: 's',
                  header: 'Status',
                  render: (e) => (
                    <>
                      {<StatusBadge status={e.status} />}{' '}
                      {e.maintenanceOverdue ? (
                        <Badge tone="danger">Maintenance overdue</Badge>
                      ) : null}
                    </>
                  ),
                },
                {
                  key: 'm',
                  header: 'Next maintenance',
                  render: (e) => formatDate(e.nextMaintenanceDue),
                  sortValue: (e) => e.nextMaintenanceDue ?? '9999',
                },
              ]}
            />
          )}
        </Card>
        {selected ? (
          <EquipmentDetail id={selected} onChanged={list.reload} />
        ) : (
          <Card>
            <EmptyState title="Select equipment to see its history." />
          </Card>
        )}
      </div>
      <RegisterDialog
        open={creating}
        onClose={() => {
          setCreating(false);
        }}
        onSaved={(id) => {
          toast.success('Equipment registered.');
          list.reload();
          setSelected(id);
        }}
      />
    </>
  );
}

function EquipmentDetail({ id, onChanged }: { id: string; onChanged: () => void }) {
  const { can } = usePermissions();
  const toast = useToast();
  const d = useApi((s) => api(`/equipment/${id}`, equipmentDetailSchema, { signal: s }), [id]);
  const departments = useApi((s) => api('/departments', departmentListSchema, { signal: s }), []);
  const [dialog, setDialog] = useState<'move' | 'maint' | null>(null);
  const [form, setForm] = useState({
    dept: '',
    location: '',
    status: '',
    note: '',
    kind: 'preventive',
    on: hospitalToday(),
    notes: '',
    cost: '',
    vendor: '',
    next: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (d.state === 'error') return <ErrorBanner message={d.error} onRetry={d.reload} />;
  if (d.data === undefined) return <Spinner />;
  const e = d.data.equipment;
  const save = async (ev: SyntheticEvent) => {
    ev.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (dialog === 'move') {
        await api(`/equipment/${id}/allocation`, equipmentDetailSchema, {
          method: 'POST',
          body: {
            ...(form.dept ? { departmentCode: form.dept } : {}),
            ...(form.location ? { locationNote: form.location } : {}),
            ...(form.status ? { status: form.status } : {}),
            ...(form.note ? { note: form.note } : {}),
          },
        });
      } else {
        const cost = form.cost ? parseRupeesToPaise(form.cost) : 0;
        if (cost === null) throw new Error('Enter the cost in rupees.');
        await api(`/equipment/${id}/maintenance`, equipmentDetailSchema, {
          method: 'POST',
          body: {
            kind: form.kind,
            performedOn: form.on,
            notes: form.notes.trim(),
            costPaise: cost,
            ...(form.vendor ? { vendor: form.vendor } : {}),
            ...(form.next ? { nextDue: form.next } : {}),
          },
        });
      }
      toast.success('Saved.');
      setDialog(null);
      d.reload();
      onChanged();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card
      title={`${e.name} · ${e.assetTag}`}
      actions={
        <>
          {can('equipment:manage') && e.status !== 'retired' ? (
            <Button
              onClick={() => {
                setDialog('move');
              }}
            >
              Move / status
            </Button>
          ) : null}
          {can('maintenance:log') ? (
            <Button
              variant="primary"
              onClick={() => {
                setDialog('maint');
              }}
            >
              Log maintenance
            </Button>
          ) : null}
        </>
      }
    >
      <p className="muted">
        {e.category} · {e.departmentName ?? 'No department'}{' '}
        {e.locationNote ? `· ${e.locationNote}` : ''} · purchased {formatDate(e.purchaseDate)}{' '}
        {e.costPaise !== null ? `for ${formatPaise(e.costPaise)}` : ''}
      </p>
      <h3>Maintenance</h3>
      {d.data.maintenance.length === 0 ? (
        <p className="muted">No maintenance logged.</p>
      ) : (
        <ul className="plain-list">
          {d.data.maintenance.map((m) => (
            <li key={m.id}>
              {formatDate(m.performedOn)} · {humanize(m.kind)} — {m.notes} (
              {formatPaise(m.costPaise)}
              {m.vendor ? `, ${m.vendor}` : ''}) · by {m.loggedBy}
              {m.nextDue ? ` · next due ${formatDate(m.nextDue)}` : ''}
            </li>
          ))}
        </ul>
      )}
      <h3>Allocation history</h3>
      <ul className="plain-list">
        {d.data.allocations.map((a, i) => (
          <li key={String(i)}>
            {formatDateTime(a.at)} · {a.departmentName ?? 'No department'}
            {a.locationNote ? ` (${a.locationNote})` : ''}
            {a.note ? ` — ${a.note}` : ''} · by {a.by}
          </li>
        ))}
      </ul>
      <Modal
        open={dialog !== null}
        title={dialog === 'move' ? 'Move or change status' : 'Log maintenance'}
        onClose={() => {
          setDialog(null);
        }}
      >
        <form onSubmit={(ev) => void save(ev)} className="stack">
          {dialog === 'move' ? (
            <div className="form-grid">
              <SelectInput
                label="Department"
                placeholder="Unchanged"
                value={form.dept}
                onChange={(ev) => {
                  setForm({ ...form, dept: ev.target.value });
                }}
                options={(departments.data?.items ?? []).map((x) => ({
                  value: x.code,
                  label: x.name,
                }))}
              />
              <TextInput
                label="Location"
                value={form.location}
                onChange={(ev) => {
                  setForm({ ...form, location: ev.target.value });
                }}
              />
              <SelectInput
                label="Status"
                placeholder="Unchanged"
                value={form.status}
                onChange={(ev) => {
                  setForm({ ...form, status: ev.target.value });
                }}
                options={['in_service', 'under_maintenance', 'retired'].map((s) => ({
                  value: s,
                  label: humanize(s),
                }))}
              />
              <TextInput
                label="Note"
                value={form.note}
                onChange={(ev) => {
                  setForm({ ...form, note: ev.target.value });
                }}
              />
            </div>
          ) : (
            <>
              <div className="form-grid">
                <SelectInput
                  label="Kind"
                  value={form.kind}
                  onChange={(ev) => {
                    setForm({ ...form, kind: ev.target.value });
                  }}
                  options={['preventive', 'repair', 'calibration', 'inspection'].map((s) => ({
                    value: s,
                    label: humanize(s),
                  }))}
                />
                <TextInput
                  label="Performed on"
                  type="date"
                  required
                  value={form.on}
                  onChange={(ev) => {
                    setForm({ ...form, on: ev.target.value });
                  }}
                />
                <TextInput
                  label="Cost (₹)"
                  inputMode="decimal"
                  value={form.cost}
                  onChange={(ev) => {
                    setForm({ ...form, cost: ev.target.value });
                  }}
                />
                <TextInput
                  label="Vendor"
                  value={form.vendor}
                  onChange={(ev) => {
                    setForm({ ...form, vendor: ev.target.value });
                  }}
                />
                <TextInput
                  label="Next due"
                  type="date"
                  value={form.next}
                  onChange={(ev) => {
                    setForm({ ...form, next: ev.target.value });
                  }}
                />
              </div>
              <TextArea
                label="Work done"
                required
                minLength={3}
                value={form.notes}
                onChange={(ev) => {
                  setForm({ ...form, notes: ev.target.value });
                }}
              />
            </>
          )}
          {error ? <ErrorBanner message={error} /> : null}
          <div className="modal-footer">
            <Button
              onClick={() => {
                setDialog(null);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" busy={busy}>
              Save
            </Button>
          </div>
        </form>
      </Modal>
    </Card>
  );
}

function RegisterDialog({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const departments = useApi(
    (s) => api('/departments', departmentListSchema, { signal: s }),
    [],
    open,
  );
  const [v, setV] = useState({
    assetTag: '',
    name: '',
    category: '',
    dept: '',
    location: '',
    purchaseDate: '',
    cost: '',
    next: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => {
    setV({ ...v, [k]: e.target.value });
  };
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    const cost = v.cost ? parseRupeesToPaise(v.cost) : undefined;
    if (cost === null) {
      setError('Enter the cost in rupees.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await api('/equipment', equipmentDetailSchema, {
        method: 'POST',
        body: {
          assetTag: v.assetTag.trim(),
          name: v.name.trim(),
          category: v.category.trim(),
          ...(v.dept ? { departmentCode: v.dept } : {}),
          ...(v.location ? { locationNote: v.location } : {}),
          ...(v.purchaseDate ? { purchaseDate: v.purchaseDate } : {}),
          ...(cost !== undefined ? { costPaise: cost } : {}),
          ...(v.next ? { nextMaintenanceDue: v.next } : {}),
        },
      });
      onSaved(r.equipment.id);
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} title="Register equipment" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="stack">
        <div className="form-grid">
          <TextInput
            label="Asset tag"
            required
            value={v.assetTag}
            onChange={set('assetTag')}
            hint="e.g. EQ-ECG-001"
          />
          <TextInput label="Name" required value={v.name} onChange={set('name')} />
          <TextInput label="Category" required value={v.category} onChange={set('category')} />
          <SelectInput
            label="Department"
            placeholder="None"
            value={v.dept}
            onChange={set('dept')}
            options={(departments.data?.items ?? []).map((x) => ({ value: x.code, label: x.name }))}
          />
          <TextInput label="Location" value={v.location} onChange={set('location')} />
          <TextInput
            label="Purchase date"
            type="date"
            value={v.purchaseDate}
            onChange={set('purchaseDate')}
          />
          <TextInput label="Cost (₹)" inputMode="decimal" value={v.cost} onChange={set('cost')} />
          <TextInput
            label="Next maintenance due"
            type="date"
            value={v.next}
            onChange={set('next')}
          />
        </div>
        {error ? <ErrorBanner message={error} /> : null}
        <div className="modal-footer">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Register
          </Button>
        </div>
      </form>
    </Modal>
  );
}
