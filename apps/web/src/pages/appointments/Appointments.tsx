import {
  APPOINTMENT_STATUSES,
  appointmentListSchema,
  appointmentSchema,
  doctorListSchema,
  type Appointment,
} from '@hospitalos/contracts';
import { useState } from 'react';

import { api } from '../../lib/api';
import { addDays, formatDate, formatTime, hospitalToday, humanize } from '../../lib/format';
import { Link, useRouter } from '../../lib/router';
import { useApi } from '../../lib/useApi';
import { usePermissions, useSession } from '../../session/session';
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
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

import { SlotPicker } from './SlotPicker';

type Pending = { kind: 'cancel' | 'no-show' | 'check-in'; appt: Appointment } | null;

export default function Appointments() {
  const { location, navigate } = useRouter();
  const { can } = usePermissions();
  const { state } = useSession();
  const toast = useToast();
  const today =
    state.status === 'signed-in' && state.hospital ? state.hospital.today : hospitalToday();
  const date = location.search.get('date') ?? today;
  const [doctorId, setDoctorId] = useState('');
  const [status, setStatus] = useState('');
  const [pending, setPending] = useState<Pending>(null);
  const [reschedule, setReschedule] = useState<Appointment | null>(null);

  const doctors = useApi(
    (signal) => api('/doctors', doctorListSchema, { signal }),
    [],
    can('schedule:read'),
  );
  const list = useApi(
    (signal) =>
      api('/appointments', appointmentListSchema, {
        query: { date, doctorId: doctorId || undefined, status: status || undefined },
        signal,
      }),
    [date, doctorId, status],
  );
  const setDate = (d: string) => {
    navigate(`/appointments?date=${d}`, { replace: true });
  };

  const act = async (p: NonNullable<Pending>, reason: string) => {
    const path = `/appointments/${p.appt.id}/${p.kind}`;
    await api(path, appointmentSchema, {
      method: 'POST',
      idempotent: true,
      body: p.kind === 'cancel' ? { reason } : undefined,
    });
    toast.success(
      p.kind === 'check-in'
        ? 'Checked in. The patient is now in the queue.'
        : p.kind === 'cancel'
          ? 'Appointment cancelled.'
          : 'Marked as no-show.',
    );
    list.reload();
  };

  return (
    <>
      <PageHeader
        title="Appointments"
        subtitle={formatDate(date)}
        actions={
          can('appointment:book') ? (
            <Link to="/appointments/new" className="btn btn-primary">
              Book appointment
            </Link>
          ) : undefined
        }
      />
      <Card>
        <Toolbar>
          <Button
            onClick={() => {
              setDate(addDays(date, -1));
            }}
            aria-label="Previous day"
          >
            ‹
          </Button>
          <TextInput
            label="Date"
            type="date"
            value={date}
            onChange={(e) => {
              if (e.target.value) setDate(e.target.value);
            }}
          />
          <Button
            onClick={() => {
              setDate(addDays(date, 1));
            }}
            aria-label="Next day"
          >
            ›
          </Button>
          {date !== today ? (
            <Button
              variant="ghost"
              onClick={() => {
                setDate(today);
              }}
            >
              Today
            </Button>
          ) : null}
          {doctors.data ? (
            <SelectInput
              label="Doctor"
              placeholder="All doctors"
              value={doctorId}
              onChange={(e) => {
                setDoctorId(e.target.value);
              }}
              options={doctors.data.items.map((d) => ({ value: d.id, label: d.fullName }))}
            />
          ) : null}
          <SelectInput
            label="Status"
            placeholder="All statuses"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
            }}
            options={APPOINTMENT_STATUSES.map((s) => ({ value: s, label: humanize(s) }))}
          />
        </Toolbar>
        {list.state === 'error' ? (
          <ErrorBanner message={list.error} onRetry={list.reload} />
        ) : list.data === undefined ? (
          <Spinner />
        ) : (
          <DataTable
            caption="Appointments"
            searchLabel="Filter by patient, MRN or appointment number"
            searchText={(a) => `${a.patient.name} ${a.patient.mrn} ${a.appointmentNo}`}
            rows={list.data.items}
            rowKey={(a) => a.id}
            empty="No appointments for this day."
            columns={[
              {
                key: 'time',
                header: 'Time',
                render: (a) =>
                  a.slotStart
                    ? formatTime(a.slotStart)
                    : a.tokenNo !== null
                      ? `Token ${String(a.tokenNo)}`
                      : 'Walk-in',
                sortValue: (a) => a.slotStart ?? `~${String(a.tokenNo ?? 0).padStart(4, '0')}`,
              },
              {
                key: 'no',
                header: 'No.',
                render: (a) => <span className="mono">{a.appointmentNo}</span>,
              },
              {
                key: 'patient',
                header: 'Patient',
                render: (a) => <Link to={`/patients/${a.patient.id}`}>{a.patient.name}</Link>,
                sortValue: (a) => a.patient.name,
              },
              {
                key: 'mrn',
                header: 'MRN',
                render: (a) => <span className="mono">{a.patient.mrn}</span>,
              },
              {
                key: 'doctor',
                header: 'Doctor',
                render: (a) => `${a.doctor.name} · ${a.doctor.departmentName}`,
                sortValue: (a) => a.doctor.name,
              },
              { key: 'kind', header: 'Type', render: (a) => humanize(a.kind) },
              {
                key: 'status',
                header: 'Status',
                render: (a) =>
                  a.didNotArrive ? (
                    <StatusBadge status="no_show" label="Did not arrive" />
                  ) : (
                    <StatusBadge status={a.status} />
                  ),
              },
              {
                key: 'actions',
                header: 'Actions',
                render: (a) => (
                  <div className="row-actions">
                    {a.status === 'booked' &&
                    a.visitDate === today &&
                    can('appointment:check_in') ? (
                      <Button
                        variant="primary"
                        onClick={() => {
                          setPending({ kind: 'check-in', appt: a });
                        }}
                      >
                        Check in
                      </Button>
                    ) : null}
                    {a.status === 'booked' && can('appointment:reschedule') ? (
                      <Button
                        onClick={() => {
                          setReschedule(a);
                        }}
                      >
                        Reschedule
                      </Button>
                    ) : null}
                    {(a.status === 'booked' || a.status === 'checked_in') &&
                    can('appointment:cancel') ? (
                      <Button
                        variant="ghost"
                        onClick={() => {
                          setPending({ kind: 'cancel', appt: a });
                        }}
                      >
                        Cancel
                      </Button>
                    ) : null}
                    {a.status === 'booked' &&
                    a.visitDate <= today &&
                    can('appointment:mark_no_show') ? (
                      <Button
                        variant="ghost"
                        onClick={() => {
                          setPending({ kind: 'no-show', appt: a });
                        }}
                      >
                        No-show
                      </Button>
                    ) : null}
                  </div>
                ),
              },
            ]}
          />
        )}
      </Card>
      <ConfirmDialog
        open={pending !== null}
        title={
          pending?.kind === 'cancel'
            ? 'Cancel appointment'
            : pending?.kind === 'no-show'
              ? 'Mark as no-show'
              : 'Check in patient'
        }
        message={
          pending
            ? `${pending.appt.patient.name} (${pending.appt.patient.mrn}) with ${pending.appt.doctor.name}.`
            : ''
        }
        confirmLabel={
          pending?.kind === 'cancel'
            ? 'Cancel appointment'
            : pending?.kind === 'no-show'
              ? 'Mark no-show'
              : 'Check in'
        }
        danger={pending?.kind !== 'check-in'}
        requireReason={pending?.kind === 'cancel'}
        onConfirm={(reason) => (pending ? act(pending, reason) : Promise.resolve())}
        onClose={() => {
          setPending(null);
        }}
      />
      <RescheduleDialog
        appt={reschedule}
        today={today}
        onClose={() => {
          setReschedule(null);
        }}
        onDone={() => {
          toast.success('Appointment rescheduled.');
          list.reload();
        }}
      />
    </>
  );
}

function RescheduleDialog({
  appt,
  today,
  onClose,
  onDone,
}: {
  appt: Appointment | null;
  today: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [date, setDate] = useState(today);
  const [slot, setSlot] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!appt) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/appointments/${appt.id}/reschedule`, appointmentSchema, {
        method: 'POST',
        idempotent: true,
        body: { slotStart: slot, reason: reason.trim() },
      });
      onDone();
      onClose();
      setSlot('');
      setReason('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reschedule.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={appt !== null} title="Reschedule appointment" onClose={onClose} wide>
      {appt ? (
        <div className="stack">
          <p>
            {appt.patient.name} with {appt.doctor.name}, currently {formatDate(appt.visitDate)}
            {appt.slotStart ? ` at ${formatTime(appt.slotStart)}` : ''}.
          </p>
          <TextInput
            label="New date"
            type="date"
            min={today}
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setSlot('');
            }}
          />
          <SlotPicker doctorId={appt.doctor.id} date={date} value={slot} onChange={setSlot} />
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
            <Button onClick={onClose}>Back</Button>
            <Button
              variant="primary"
              busy={busy}
              disabled={!slot || reason.trim().length < 3}
              onClick={() => void submit()}
            >
              Move appointment
            </Button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
