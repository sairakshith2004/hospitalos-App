import {
  departmentListSchema,
  doctorListSchema,
  staffListSchema,
  doctorSchema,
  scheduleListSchema,
  type Doctor,
} from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';
import { z } from 'zod';

import { api, messageOf } from '../../lib/api';
import { formatDate, formatPaise, parseRupeesToPaise } from '../../lib/format';
import { useApi } from '../../lib/useApi';
import { usePermissions } from '../../session/session';
import {
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  PageHeader,
  SelectInput,
  Spinner,
  StatusBadge,
  TextInput,
} from '../../ui/core';
import { ConfirmDialog, Modal } from '../../ui/dialog';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

const DAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** Doctor weekly hours (which generate bookable slots) and consultation fees. */
export default function Doctors() {
  const list = useApi((signal) => api('/doctors', doctorListSchema, { signal }), []);
  const [selected, setSelected] = useState<Doctor | null>(null);
  const [adding, setAdding] = useState(false);
  const { can } = usePermissions();
  const toast = useToast();
  return (
    <>
      <PageHeader
        title="Doctors & schedules"
        subtitle="Weekly consulting hours create the appointment slots reception can book."
        actions={
          can('schedule:manage') && can('fee:manage') ? (
            <Button
              variant="primary"
              onClick={() => {
                setAdding(true);
              }}
            >
              Add doctor
            </Button>
          ) : undefined
        }
      />
      <AddDoctorDialog
        open={adding}
        existing={list.data?.items ?? []}
        onClose={() => {
          setAdding(false);
        }}
        onSaved={(d) => {
          toast.success(`${d.fullName} added. Now set their consulting hours.`);
          list.reload();
          setSelected(d);
        }}
      />
      <div className="grid-2">
        <Card title="Doctors">
          {list.state === 'error' ? (
            <ErrorBanner message={list.error} onRetry={list.reload} />
          ) : list.data === undefined ? (
            <Spinner />
          ) : (
            <DataTable
              rows={list.data.items}
              rowKey={(d) => d.id}
              onRowClick={setSelected}
              columns={[
                {
                  key: 'n',
                  header: 'Doctor',
                  render: (d) => d.fullName,
                  sortValue: (d) => d.fullName,
                },
                {
                  key: 'd',
                  header: 'Department',
                  render: (d) => d.departmentName,
                  sortValue: (d) => d.departmentName,
                },
                {
                  key: 'f',
                  header: 'Fee',
                  align: 'right',
                  render: (d) => formatPaise(d.consultationFeePaise),
                },
                {
                  key: 's',
                  header: 'Status',
                  render: (d) => <StatusBadge status={d.active ? 'active' : 'disabled'} />,
                },
              ]}
            />
          )}
        </Card>
        {selected ? (
          <DoctorDetail
            doctor={selected}
            onFeeChanged={(d) => {
              setSelected(d);
              list.reload();
            }}
          />
        ) : (
          <Card>
            <EmptyState title="Select a doctor to manage their hours and fee." />
          </Card>
        )}
      </div>
    </>
  );
}

function DoctorDetail({
  doctor,
  onFeeChanged,
}: {
  doctor: Doctor;
  onFeeChanged: (d: Doctor) => void;
}) {
  const { can } = usePermissions();
  const toast = useToast();
  const schedules = useApi(
    (signal) => api(`/doctors/${doctor.id}/schedules`, scheduleListSchema, { signal }),
    [doctor.id],
  );
  const [adding, setAdding] = useState(false);
  const [fee, setFee] = useState(false);
  const [deactivate, setDeactivate] = useState<string | null>(null);
  return (
    <Card
      title={doctor.fullName}
      actions={
        <>
          {can('fee:manage') ? (
            <Button
              onClick={() => {
                setFee(true);
              }}
            >
              Change fee
            </Button>
          ) : null}
          {can('schedule:manage') ? (
            <Button
              variant="primary"
              onClick={() => {
                setAdding(true);
              }}
            >
              Add hours
            </Button>
          ) : null}
        </>
      }
    >
      <p className="muted">
        {doctor.specialty} · {doctor.departmentName} · fee{' '}
        {formatPaise(doctor.consultationFeePaise)}
      </p>
      {schedules.state === 'error' ? (
        <ErrorBanner message={schedules.error} />
      ) : schedules.data === undefined ? (
        <Spinner />
      ) : (
        <DataTable
          rows={schedules.data.items}
          rowKey={(s) => s.id}
          empty="No consulting hours set."
          columns={[
            {
              key: 'd',
              header: 'Day',
              render: (s) => DAYS[s.weekday] ?? '',
              sortValue: (s) => s.weekday,
            },
            { key: 't', header: 'Hours', render: (s) => `${s.startTime}–${s.endTime}` },
            { key: 'm', header: 'Slot', render: (s) => `${String(s.slotMinutes)} min` },
            {
              key: 'v',
              header: 'Valid',
              render: (s) =>
                `${formatDate(s.validFrom)} – ${s.validTo ? formatDate(s.validTo) : 'open'}`,
            },
            {
              key: 'a',
              header: 'Status',
              render: (s) => <StatusBadge status={s.active ? 'active' : 'disabled'} />,
            },
            ...(can('schedule:manage')
              ? [
                  {
                    key: 'x',
                    header: '',
                    render: (s: { id: string; active: boolean }) =>
                      s.active ? (
                        <Button
                          variant="ghost"
                          onClick={() => {
                            setDeactivate(s.id);
                          }}
                        >
                          End
                        </Button>
                      ) : null,
                  },
                ]
              : []),
          ]}
        />
      )}
      <AddHours
        open={adding}
        doctor={doctor}
        onClose={() => {
          setAdding(false);
        }}
        onSaved={() => {
          toast.success('Consulting hours added.');
          schedules.reload();
        }}
      />
      <FeeDialog
        open={fee}
        doctor={doctor}
        onClose={() => {
          setFee(false);
        }}
        onSaved={(d) => {
          toast.success('Fee updated for new appointments.');
          onFeeChanged(d);
        }}
      />
      <ConfirmDialog
        open={deactivate !== null}
        title="End these consulting hours"
        message="No new slots are offered for these hours. Existing appointments are kept."
        confirmLabel="End hours"
        danger
        requireReason
        onConfirm={async (reason) => {
          await api(`/schedules/${deactivate ?? ''}/deactivate`, z.undefined(), {
            method: 'POST',
            body: { reason },
          });
          toast.success('Hours ended.');
          schedules.reload();
        }}
        onClose={() => {
          setDeactivate(null);
        }}
      />
    </Card>
  );
}

function AddHours({
  open,
  doctor,
  onClose,
  onSaved,
}: {
  open: boolean;
  doctor: Doctor;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [v, setV] = useState({
    weekday: '1',
    startTime: '09:00',
    endTime: '13:00',
    slotMinutes: String(doctor.defaultSlotMinutes),
    validFrom: '',
    validTo: '',
    reason: '',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/doctors/${doctor.id}/schedules`, z.object({ id: z.string() }), {
        method: 'POST',
        body: {
          weekday: Number(v.weekday),
          startTime: v.startTime,
          endTime: v.endTime,
          slotMinutes: Number(v.slotMinutes),
          reason: v.reason.trim(),
          ...(v.validFrom ? { validFrom: v.validFrom } : {}),
          ...(v.validTo ? { validTo: v.validTo } : {}),
        },
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} title={`Add consulting hours — ${doctor.fullName}`} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="stack">
        <div className="form-grid">
          <SelectInput
            label="Day"
            value={v.weekday}
            onChange={(e) => {
              setV({ ...v, weekday: e.target.value });
            }}
            options={DAYS.slice(1).map((d, i) => ({ value: String(i + 1), label: d }))}
          />
          <TextInput
            label="Slot length (minutes)"
            type="number"
            min={5}
            max={120}
            value={v.slotMinutes}
            onChange={(e) => {
              setV({ ...v, slotMinutes: e.target.value });
            }}
          />
          <TextInput
            label="From"
            type="time"
            required
            value={v.startTime}
            onChange={(e) => {
              setV({ ...v, startTime: e.target.value });
            }}
          />
          <TextInput
            label="To"
            type="time"
            required
            value={v.endTime}
            onChange={(e) => {
              setV({ ...v, endTime: e.target.value });
            }}
          />
          <TextInput
            label="Valid from (optional)"
            type="date"
            value={v.validFrom}
            onChange={(e) => {
              setV({ ...v, validFrom: e.target.value });
            }}
          />
          <TextInput
            label="Valid until (optional)"
            type="date"
            value={v.validTo}
            onChange={(e) => {
              setV({ ...v, validTo: e.target.value });
            }}
          />
        </div>
        <TextInput
          label="Reason (kept in the audit trail)"
          required
          value={v.reason}
          onChange={(e) => {
            setV({ ...v, reason: e.target.value });
          }}
        />
        {error ? <ErrorBanner message={error} /> : null}
        <div className="modal-footer">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Add hours
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function FeeDialog({
  open,
  doctor,
  onClose,
  onSaved,
}: {
  open: boolean;
  doctor: Doctor;
  onClose: () => void;
  onSaved: (d: Doctor) => void;
}) {
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    const paise = parseRupeesToPaise(amount);
    if (paise === null) {
      setError('Enter the fee in rupees, e.g. 500 or 750.00.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const d = await api(`/doctors/${doctor.id}/fee`, doctorSchema, {
        method: 'PUT',
        body: { consultationFeePaise: paise, reason: reason.trim() },
      });
      onSaved(d);
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} title={`Consultation fee — ${doctor.fullName}`} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="stack">
        <p>
          Current fee: {formatPaise(doctor.consultationFeePaise)}. Applies to consultations charged
          from now on.
        </p>
        <TextInput
          label="New fee (₹)"
          inputMode="decimal"
          required
          value={amount}
          onChange={(e) => {
            setAmount(e.target.value);
          }}
        />
        <TextInput
          label="Reason (kept in the audit trail)"
          required
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
          }}
        />
        {error ? <ErrorBanner message={error} /> : null}
        <div className="modal-footer">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Save fee
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function AddDoctorDialog({
  open,
  existing,
  onClose,
  onSaved,
}: {
  open: boolean;
  existing: readonly Doctor[];
  onClose: () => void;
  onSaved: (d: Doctor) => void;
}) {
  const staff = useApi((signal) => api('/admin/staff', staffListSchema, { signal }), [], open);
  const departments = useApi(
    (signal) => api('/departments', departmentListSchema, { signal }),
    [],
    open,
  );
  const [v, setV] = useState({
    userId: '',
    departmentCode: '',
    specialty: '',
    registrationNo: '',
    slot: '15',
    fee: '',
    reason: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const taken = new Set(existing.map((d) => d.fullName));
  const candidates = (staff.data?.items ?? []).filter(
    (u) => u.status === 'active' && u.roles.includes('DOC') && !taken.has(u.fullName),
  );
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    const fee = parseRupeesToPaise(v.fee);
    if (fee === null) {
      setError('Enter the consultation fee in rupees (as approved by the hospital).');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const d = await api('/doctors', doctorSchema, {
        method: 'POST',
        body: {
          userId: v.userId,
          departmentCode: v.departmentCode,
          specialty: v.specialty.trim(),
          registrationNo: v.registrationNo.trim(),
          defaultSlotMinutes: Number(v.slot),
          consultationFeePaise: fee,
          reason: v.reason.trim(),
        },
      });
      setV({
        userId: '',
        departmentCode: '',
        specialty: '',
        registrationNo: '',
        slot: '15',
        fee: '',
        reason: '',
      });
      onSaved(d);
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => {
    setV({ ...v, [k]: e.target.value });
  };
  return (
    <Modal open={open} title="Add doctor" onClose={onClose} wide>
      <form onSubmit={(e) => void submit(e)} className="stack">
        <p className="muted">
          Create the staff account first (Staff accounts) and grant it the Doctor role.
        </p>
        <div className="form-grid">
          <SelectInput
            label="Staff account (Doctor role)"
            required
            placeholder={candidates.length ? 'Select…' : 'No doctor accounts without a profile'}
            value={v.userId}
            onChange={set('userId')}
            options={candidates.map((u) => ({
              value: u.id,
              label: `${u.fullName} (${u.username})`,
            }))}
          />
          <SelectInput
            label="Department"
            required
            placeholder="Select…"
            value={v.departmentCode}
            onChange={set('departmentCode')}
            options={(departments.data?.items ?? [])
              .filter((d) => d.isClinical)
              .map((d) => ({ value: d.code, label: d.name }))}
          />
          <TextInput label="Specialty" required value={v.specialty} onChange={set('specialty')} />
          <TextInput
            label="Medical council registration no."
            required
            value={v.registrationNo}
            onChange={set('registrationNo')}
          />
          <TextInput
            label="Default slot (minutes)"
            type="number"
            min={5}
            max={120}
            value={v.slot}
            onChange={set('slot')}
          />
          <TextInput
            label="Consultation fee (₹)"
            required
            inputMode="decimal"
            value={v.fee}
            onChange={set('fee')}
          />
        </div>
        <TextInput
          label="Reason (audited)"
          required
          minLength={3}
          value={v.reason}
          onChange={set('reason')}
        />
        {error ? <ErrorBanner message={error} /> : null}
        <div className="modal-footer">
          <Button onClick={onClose}>Cancel</Button>
          <Button
            type="submit"
            variant="primary"
            busy={busy}
            disabled={!v.userId || !v.departmentCode}
          >
            Add doctor
          </Button>
        </div>
      </form>
    </Modal>
  );
}
