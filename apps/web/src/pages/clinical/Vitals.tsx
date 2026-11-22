import { appointmentSchema, chartSchema } from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';
import { z } from 'zod';

import { api, ApiError, messageOf } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useRouter } from '../../lib/router';
import { usePermissions } from '../../session/session';
import { useApi } from '../../lib/useApi';
import { Button, Card, ErrorBanner, PageHeader, Spinner, TextInput } from '../../ui/core';
import { PatientBanner } from '../../ui/patient';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

type Form = Record<
  'tempC' | 'pulse' | 'bpSys' | 'bpDia' | 'respRate' | 'spo2' | 'weightKg' | 'heightCm',
  string
>;
const EMPTY: Form = {
  tempC: '',
  pulse: '',
  bpSys: '',
  bpDia: '',
  respRate: '',
  spo2: '',
  weightKg: '',
  heightCm: '',
};
const INTEGER = new Set(['pulse', 'bpSys', 'bpDia', 'respRate', 'spo2']);

/** Nurse (or doctor) records vital signs for a checked-in visit. Ranges are checked by the server. */
export default function Vitals({ params }: { params: Record<string, string> }) {
  const appointmentId = params.appointmentId ?? '';
  const toast = useToast();
  const { navigate, location } = useRouter();
  const { canAny } = usePermissions();
  // Nurses cannot read appointments directly: the queue passes the visit's patient and number.
  const fromQueue = location.search.get('patientId') ?? '';
  const appt = useApi(
    (signal) => api(`/appointments/${appointmentId}`, appointmentSchema, { signal }),
    [appointmentId],
    fromQueue === '' && canAny(['appointment:read_all', 'encounter:write']),
  );
  const patientId = fromQueue || (appt.data?.patient.id ?? '');
  const visitLabel =
    location.search.get('visit') ??
    (appt.data ? `${appt.data.appointmentNo} · ${appt.data.doctor.name}` : '');
  const chart = useApi(
    (signal) => api(`/patients/${patientId}/chart`, chartSchema, { signal }),
    [patientId],
    patientId !== '',
  );
  const [form, setForm] = useState<Form>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setErrors({});
    const body: Record<string, number | string> = { appointmentId };
    for (const [k, v] of Object.entries(form)) {
      if (v.trim() !== '') body[k] = INTEGER.has(k) ? Number.parseInt(v, 10) : Number(v);
    }
    try {
      await api('/vitals', z.object({ id: z.string() }), { method: 'POST', body });
      toast.success('Vital signs recorded.');
      setForm(EMPTY);
      chart.reload();
    } catch (err) {
      if (err instanceof ApiError) {
        const fe: Record<string, string> = {};
        for (const f of err.fields) fe[f.path] = f.message;
        setErrors(fe);
      }
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  const field = (k: keyof Form, label: string, step = '1') => (
    <TextInput
      label={label}
      type="number"
      step={step}
      inputMode="decimal"
      value={form[k]}
      error={errors[k]}
      onChange={(e) => {
        setForm({ ...form, [k]: e.target.value });
      }}
    />
  );

  if (fromQueue === '' && appt.state === 'error')
    return <ErrorBanner message={appt.error} onRetry={appt.reload} />;
  if (patientId === '') return <Spinner />;
  return (
    <>
      <PageHeader
        title="Record vital signs"
        subtitle={visitLabel}
        actions={
          <Button
            onClick={() => {
              navigate('/queue');
            }}
          >
            Back to queue
          </Button>
        }
      />
      {chart.data ? (
        <PatientBanner
          patient={chart.data.patient}
          allergies={chart.data.allergies.filter((a) => a.status === 'active')}
        />
      ) : null}
      <div className="grid-2">
        <Card title="New measurement">
          <form onSubmit={(e) => void submit(e)} className="stack">
            <div className="form-grid">
              {field('bpSys', 'BP systolic (mmHg)')}
              {field('bpDia', 'BP diastolic (mmHg)')}
              {field('pulse', 'Pulse (/min)')}
              {field('tempC', 'Temperature (°C)', '0.1')}
              {field('spo2', 'SpO₂ (%)')}
              {field('respRate', 'Respiratory rate (/min)')}
              {field('weightKg', 'Weight (kg)', '0.1')}
              {field('heightCm', 'Height (cm)', '0.1')}
            </div>
            {error ? <ErrorBanner message={error} /> : null}
            <Button type="submit" variant="primary" busy={busy}>
              Save vital signs
            </Button>
          </form>
        </Card>
        <Card title="Earlier measurements">
          {chart.data ? (
            <DataTable
              rows={chart.data.vitals}
              rowKey={(v) => v.id}
              empty="None recorded yet."
              pageSize={8}
              columns={[
                { key: 'at', header: 'Recorded', render: (v) => formatDateTime(v.recordedAt) },
                {
                  key: 'bp',
                  header: 'BP',
                  render: (v) =>
                    v.bpSys !== null ? `${String(v.bpSys)}/${String(v.bpDia ?? '')}` : '—',
                },
                { key: 'p', header: 'Pulse', render: (v) => v.pulse ?? '—' },
                { key: 't', header: 'Temp', render: (v) => v.tempC ?? '—' },
                { key: 's', header: 'SpO₂', render: (v) => v.spo2 ?? '—' },
                { key: 'by', header: 'By', render: (v) => v.recordedBy },
              ]}
            />
          ) : (
            <Spinner />
          )}
        </Card>
      </div>
    </>
  );
}
