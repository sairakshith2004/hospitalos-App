import {
  appointmentSchema,
  departmentListSchema,
  doctorListSchema,
  patientSearchResultSchema,
  patientSummarySchema,
} from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';

import { api, messageOf } from '../../lib/api';
import { addDays, formatDate, formatPaise, formatTime, hospitalToday } from '../../lib/format';
import { Link, useRouter } from '../../lib/router';
import { useApi } from '../../lib/useApi';
import { useSession } from '../../session/session';
import {
  Button,
  Card,
  ErrorBanner,
  Notice,
  PageHeader,
  SelectInput,
  Spinner,
  TextInput,
} from '../../ui/core';
import { PatientBanner } from '../../ui/patient';
import { useToast } from '../../ui/toast';

import { SlotPicker } from './SlotPicker';

export default function BookAppointment() {
  const { location, navigate } = useRouter();
  const { state } = useSession();
  const toast = useToast();
  const today =
    state.status === 'signed-in' && state.hospital ? state.hospital.today : hospitalToday();
  const [patientId, setPatientId] = useState(location.search.get('patientId') ?? '');
  const followUpId = location.search.get('followUpId') ?? undefined;
  const [department, setDepartment] = useState('');
  const [doctorId, setDoctorId] = useState(location.search.get('doctorId') ?? '');
  const [date, setDate] = useState(today);
  const [slot, setSlot] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const patient = useApi(
    (signal) => api(`/patients/${patientId}`, patientSummarySchema, { signal }),
    [patientId],
    patientId !== '',
  );
  const departments = useApi((signal) => api('/departments', departmentListSchema, { signal }), []);
  const doctors = useApi((signal) => api('/doctors', doctorListSchema, { signal }), []);
  const doctorOptions = (doctors.data?.items ?? []).filter(
    (d) => d.active && (department === '' || d.departmentCode === department),
  );
  const doctor = doctors.data?.items.find((d) => d.id === doctorId);

  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const appt = await api('/appointments', appointmentSchema, {
        method: 'POST',
        idempotent: true,
        body: { patientId, doctorId, slotStart: slot, ...(followUpId ? { followUpId } : {}) },
      });
      toast.success(
        `Booked ${appt.appointmentNo} on ${formatDate(appt.visitDate)} at ${formatTime(appt.slotStart)}.`,
      );
      navigate(`/appointments?date=${appt.visitDate}`);
    } catch (err) {
      setError(messageOf(err));
      setSlot('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title={followUpId ? 'Book follow-up appointment' : 'Book appointment'} />
      <form onSubmit={(e) => void submit(e)} className="stack">
        <Card title="1. Patient">
          {patientId === '' ? (
            <PatientPicker onPick={setPatientId} />
          ) : patient.state === 'error' ? (
            <ErrorBanner message={patient.error} />
          ) : patient.data ? (
            <div className="row-between">
              <PatientBanner patient={patient.data} />
              {followUpId ? null : (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setPatientId('');
                  }}
                >
                  Change patient
                </Button>
              )}
            </div>
          ) : (
            <Spinner />
          )}
        </Card>
        <Card title="2. Department and doctor">
          <div className="form-grid">
            <SelectInput
              label="Department"
              placeholder="All departments"
              value={department}
              onChange={(e) => {
                setDepartment(e.target.value);
                setDoctorId('');
                setSlot('');
              }}
              options={(departments.data?.items ?? [])
                .filter((d) => d.isClinical)
                .map((d) => ({ value: d.code, label: d.name }))}
            />
            <SelectInput
              label="Doctor"
              required
              placeholder="Select a doctor…"
              value={doctorId}
              onChange={(e) => {
                setDoctorId(e.target.value);
                setSlot('');
              }}
              options={doctorOptions.map((d) => ({
                value: d.id,
                label: `${d.fullName} — ${d.specialty || d.departmentName}`,
              }))}
            />
          </div>
          {doctor ? (
            <p className="muted">
              Consultation fee {formatPaise(doctor.consultationFeePaise)} ·{' '}
              {doctor.defaultSlotMinutes}-minute slots
            </p>
          ) : null}
        </Card>
        <Card title="3. Date and time">
          <div className="toolbar">
            <TextInput
              label="Date"
              type="date"
              min={today}
              max={addDays(today, 90)}
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setSlot('');
              }}
            />
          </div>
          <SlotPicker doctorId={doctorId} date={date} value={slot} onChange={setSlot} />
        </Card>
        {error ? <ErrorBanner message={error} /> : null}
        {slot && doctor && patient.data ? (
          <Notice tone="info">
            {patient.data.firstName} {patient.data.lastName} with {doctor.fullName} on{' '}
            {formatDate(date)} at {formatTime(slot)}.
          </Notice>
        ) : null}
        <div className="form-actions">
          <Link to="/appointments" className="btn btn-secondary">
            Cancel
          </Link>
          <Button
            type="submit"
            variant="primary"
            busy={busy}
            disabled={!patientId || !doctorId || !slot}
          >
            Confirm booking
          </Button>
        </div>
      </form>
    </>
  );
}

function PatientPicker({ onPick }: { onPick: (id: string) => void }) {
  const [q, setQ] = useState('');
  const results = useApi(
    (signal) => api('/patients', patientSearchResultSchema, { query: { q: q.trim() }, signal }),
    [q],
    q.trim().length >= 2,
  );
  return (
    <div className="stack">
      <TextInput
        label="Find patient (name, phone or MRN)"
        value={q}
        autoFocus
        onChange={(e) => {
          setQ(e.target.value);
        }}
      />
      {results.state === 'error' ? <ErrorBanner message={results.error} /> : null}
      {q.trim().length >= 2 && results.data ? (
        results.data.items.length === 0 ? (
          <p className="muted">
            No match. <Link to="/patients/new">Register a new patient</Link>.
          </p>
        ) : (
          <ul className="pick-list">
            {results.data.items.slice(0, 8).map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => {
                    onPick(p.id);
                  }}
                >
                  <strong>
                    {p.firstName} {p.lastName}
                  </strong>{' '}
                  <span className="mono">{p.mrn}</span> · {p.ageYears} y · {p.phone}
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </div>
  );
}
