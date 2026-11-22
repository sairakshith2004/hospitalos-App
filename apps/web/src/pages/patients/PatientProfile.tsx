import {
  appointmentSchema,
  auditListSchema,
  hospitalInfoSchema,
  chartSchema,
  doctorListSchema,
  invoiceListSchema,
  patientSummarySchema,
  visitHistorySchema,
  type PatientSummary,
} from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';
import { z } from 'zod';

import { api, ApiError, messageOf } from '../../lib/api';
import { formatDate, formatDateTime, formatPaise } from '../../lib/format';
import { Link, useRouter } from '../../lib/router';
import { useApi } from '../../lib/useApi';
import { usePermissions } from '../../session/session';
import {
  Button,
  Card,
  DetailList,
  ErrorBanner,
  PageHeader,
  SelectInput,
  Spinner,
  StatusBadge,
  TextInput,
} from '../../ui/core';
import { ConfirmDialog, Modal } from '../../ui/dialog';
import { PatientBanner } from '../../ui/patient';
import { Tabs } from '../../ui/tabs';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

import { ChartView } from './ChartView';
import { fieldErrors, patientBody, PatientFields, type PatientFormValue } from './PatientForm';

export default function PatientProfile({ params }: { params: Record<string, string> }) {
  const id = params.id ?? '';
  const { can } = usePermissions();
  const patient = useApi(
    (signal) => api(`/patients/${id}`, patientSummarySchema, { signal }),
    [id],
  );
  const chart = useApi(
    (signal) => api(`/patients/${id}/chart`, chartSchema, { signal }),
    [id],
    can('patient:read_clinical'),
  );
  const [tab, setTab] = useState('overview');
  const [walkIn, setWalkIn] = useState(false);

  if (patient.state === 'error')
    return <ErrorBanner message={patient.error} onRetry={patient.reload} />;
  if (patient.data === undefined) return <Spinner />;
  const p = patient.data;

  const tabs = [
    { id: 'overview', label: 'Demographics' },
    { id: 'visits', label: 'Visits' },
    ...(can('patient:read_clinical') ? [{ id: 'chart', label: 'Clinical record' }] : []),
    ...(can('invoice:read') ? [{ id: 'invoices', label: 'Invoices' }] : []),
    ...(can('audit:read') ? [{ id: 'access', label: 'Access history' }] : []),
  ];

  return (
    <>
      <PageHeader
        title={`${p.firstName} ${p.lastName}`}
        subtitle={<span className="mono">{p.mrn}</span>}
        actions={
          <>
            {can('appointment:check_in') ? (
              <Button
                onClick={() => {
                  setWalkIn(true);
                }}
              >
                Walk-in visit
              </Button>
            ) : null}
            {can('appointment:book') ? (
              <Link to={`/appointments/new?patientId=${p.id}`} className="btn btn-primary">
                Book appointment
              </Link>
            ) : null}
          </>
        }
      />
      <PatientBanner
        patient={p}
        allergies={chart.data?.allergies.filter((a) => a.status === 'active')}
      />
      <Tabs tabs={tabs} active={tab} onChange={setTab} />
      {tab === 'overview' ? (
        <Overview patient={p} onSaved={patient.reload} onAllergy={chart.reload} />
      ) : tab === 'visits' ? (
        <Visits patientId={p.id} />
      ) : tab === 'chart' ? (
        chart.state === 'error' ? (
          <ErrorBanner message={chart.error} onRetry={chart.reload} />
        ) : chart.data ? (
          <ChartView chart={chart.data} />
        ) : (
          <Spinner />
        )
      ) : tab === 'access' ? (
        <AccessHistory patientId={p.id} />
      ) : (
        <PatientInvoices patientId={p.id} />
      )}
      <WalkInDialog
        open={walkIn}
        patient={p}
        onClose={() => {
          setWalkIn(false);
        }}
      />
    </>
  );
}

function Overview({
  patient,
  onSaved,
  onAllergy,
}: {
  patient: PatientSummary;
  onSaved: () => void;
  onAllergy: () => void;
}) {
  const { can } = usePermissions();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState<PatientFormValue>(() => toForm(patient));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [allergyOpen, setAllergyOpen] = useState(false);
  const hospital = useApi((signal) => api('/hospital', hospitalInfoSchema, { signal }), []);
  const notice = hospital.data?.privacyNotice ?? null;
  const [consenting, setConsenting] = useState(false);

  const save = async (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setErrors({});
    try {
      await api(`/patients/${patient.id}`, patientSummarySchema, {
        method: 'PATCH',
        body: { ...patientBody(value), version: patient.version },
      });
      toast.success('Patient details updated.');
      setEditing(false);
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.fields.length > 0) setErrors(fieldErrors(err.fields));
      setError(
        err instanceof ApiError && err.status === 409
          ? 'Someone else changed this record while you were editing. Reload and try again.'
          : messageOf(err),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid-2">
      <Card
        title="Demographics"
        actions={
          can('patient:update_demographics') && !editing ? (
            <Button
              onClick={() => {
                setValue(toForm(patient));
                setEditing(true);
              }}
            >
              Edit
            </Button>
          ) : undefined
        }
      >
        {editing ? (
          <form onSubmit={(e) => void save(e)} className="stack">
            <PatientFields value={value} onChange={setValue} errors={errors} />
            {error ? <ErrorBanner message={error} /> : null}
            <div className="form-actions">
              <Button
                onClick={() => {
                  setEditing(false);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" busy={busy}>
                Save changes
              </Button>
            </div>
          </form>
        ) : (
          <DetailList
            items={[
              [
                'MRN',
                <span className="mono" key="m">
                  {patient.mrn}
                </span>,
              ],
              ['Date of birth', `${formatDate(patient.dob)} (${String(patient.ageYears)} y)`],
              ['Sex', patient.sex],
              ['Phone', patient.phone],
              ['Email', patient.email ?? '—'],
              ['Address', patient.address ?? '—'],
              ['Blood group', patient.bloodGroup ?? 'Not known'],
              ['Registered', formatDateTime(patient.createdAt)],
              [
                'Privacy notice',
                patient.consent
                  ? `Version ${patient.consent.noticeVersion} acknowledged ${formatDateTime(patient.consent.recordedAt)}`
                  : 'No acknowledgement recorded',
              ],
            ]}
          />
        )}
      </Card>
      {notice !== null &&
      patient.consent?.noticeVersion !== notice.version &&
      can('patient:update_demographics') ? (
        <Card
          title={`Privacy notice ${notice.version} not yet acknowledged`}
          actions={
            <Button
              onClick={() => {
                setConsenting(true);
              }}
            >
              Record acknowledgement
            </Button>
          }
        >
          <p className="muted">
            Give the current privacy notice to the patient at their next visit and record it here.
          </p>
          <ConfirmDialog
            open={consenting}
            title={`Privacy notice ${notice.version}`}
            message={<p className="message-body">{notice.text}</p>}
            confirmLabel="Patient acknowledges"
            onConfirm={async () => {
              await api(`/patients/${patient.id}/consent`, patientSummarySchema, {
                method: 'POST',
                body: { privacyNoticeVersion: notice.version },
              });
              toast.success('Acknowledgement recorded.');
              onSaved();
            }}
            onClose={() => {
              setConsenting(false);
            }}
          />
        </Card>
      ) : null}
      {can('allergy:record') ? (
        <Card
          title="Allergies"
          actions={
            <Button
              onClick={() => {
                setAllergyOpen(true);
              }}
            >
              Record allergy
            </Button>
          }
        >
          <p className="muted">
            Recorded allergies are shown on the patient banner and checked when medicines are
            prescribed.
          </p>
        </Card>
      ) : null}
      <AllergyDialog
        open={allergyOpen}
        patientId={patient.id}
        onClose={() => {
          setAllergyOpen(false);
        }}
        onSaved={() => {
          toast.success('Allergy recorded.');
          onAllergy();
        }}
      />
    </div>
  );
}

function toForm(p: PatientSummary): PatientFormValue {
  return {
    firstName: p.firstName,
    lastName: p.lastName,
    dob: p.dob,
    sex: p.sex,
    phone: p.phone,
    email: p.email ?? '',
    address: p.address ?? '',
    bloodGroup: p.bloodGroup ?? '',
  };
}

function AllergyDialog({
  open,
  patientId,
  onClose,
  onSaved,
}: {
  open: boolean;
  patientId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [substance, setSubstance] = useState('');
  const [reaction, setReaction] = useState('');
  const [severity, setSeverity] = useState('unknown');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/patients/${patientId}/allergies`, z.object({ id: z.string() }), {
        method: 'POST',
        body: {
          substance: substance.trim(),
          severity,
          ...(reaction.trim() ? { reaction: reaction.trim() } : {}),
        },
      });
      setSubstance('');
      setReaction('');
      onSaved();
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} title="Record allergy" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="stack">
        <TextInput
          label="Substance"
          required
          maxLength={120}
          value={substance}
          onChange={(e) => {
            setSubstance(e.target.value);
          }}
        />
        <TextInput
          label="Reaction"
          maxLength={300}
          value={reaction}
          onChange={(e) => {
            setReaction(e.target.value);
          }}
        />
        <SelectInput
          label="Severity"
          value={severity}
          onChange={(e) => {
            setSeverity(e.target.value);
          }}
          options={['mild', 'moderate', 'severe', 'unknown'].map((s) => ({ value: s, label: s }))}
        />
        {error ? <ErrorBanner message={error} /> : null}
        <div className="modal-footer">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Save allergy
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function Visits({ patientId }: { patientId: string }) {
  const visits = useApi(
    (signal) => api(`/patients/${patientId}/visits`, visitHistorySchema, { signal }),
    [patientId],
  );
  if (visits.state === 'error')
    return <ErrorBanner message={visits.error} onRetry={visits.reload} />;
  if (visits.data === undefined) return <Spinner />;
  return (
    <Card title="Visit history">
      <DataTable
        rows={visits.data.items}
        rowKey={(v) => v.appointmentId}
        empty="No visits yet."
        columns={[
          {
            key: 'date',
            header: 'Date',
            render: (v) => formatDate(v.visitDate),
            sortValue: (v) => v.visitDate,
          },
          {
            key: 'no',
            header: 'Appointment',
            render: (v) => <span className="mono">{v.appointmentNo}</span>,
          },
          { key: 'doctor', header: 'Doctor', render: (v) => v.doctorName },
          { key: 'dept', header: 'Department', render: (v) => v.departmentName },
          { key: 'status', header: 'Status', render: (v) => <StatusBadge status={v.status} /> },
        ]}
      />
    </Card>
  );
}

function PatientInvoices({ patientId }: { patientId: string }) {
  const { navigate } = useRouter();
  const list = useApi(
    (signal) => api('/invoices', invoiceListSchema, { query: { patientId }, signal }),
    [patientId],
  );
  if (list.state === 'error') return <ErrorBanner message={list.error} onRetry={list.reload} />;
  if (list.data === undefined) return <Spinner />;
  return (
    <Card title="Invoices">
      <DataTable
        rows={list.data.items}
        rowKey={(i) => i.id}
        empty="No invoices for this patient."
        onRowClick={(i) => {
          navigate(`/billing/invoices/${i.id}`);
        }}
        columns={[
          {
            key: 'no',
            header: 'Invoice',
            render: (i) => <span className="mono">{i.invoiceNo ?? 'Draft'}</span>,
          },
          { key: 'status', header: 'Status', render: (i) => <StatusBadge status={i.status} /> },
          {
            key: 'total',
            header: 'Total',
            align: 'right',
            render: (i) => formatPaise(i.totalPaise),
          },
          { key: 'paid', header: 'Paid', align: 'right', render: (i) => formatPaise(i.paidPaise) },
          {
            key: 'due',
            header: 'Collectable',
            align: 'right',
            render: (i) => formatPaise(i.collectablePaise),
          },
        ]}
      />
    </Card>
  );
}

function AccessHistory({ patientId }: { patientId: string }) {
  const list = useApi(
    (signal) => api(`/patients/${patientId}/access-history`, auditListSchema, { signal }),
    [patientId],
  );
  if (list.state === 'error') return <ErrorBanner message={list.error} onRetry={list.reload} />;
  if (list.data === undefined) return <Spinner />;
  return (
    <Card title="Who opened or changed this record">
      <DataTable
        rows={list.data.items}
        rowKey={(r) => r.id}
        empty="No recorded access."
        pageSize={50}
        columns={[
          { key: 'at', header: 'When', render: (r) => formatDateTime(r.occurredAt) },
          { key: 'who', header: 'Staff member', render: (r) => r.actor },
          { key: 'a', header: 'Action', render: (r) => <span className="mono">{r.action}</span> },
          { key: 'r', header: 'Reason', render: (r) => r.reason ?? '' },
        ]}
      />
    </Card>
  );
}

function WalkInDialog({
  open,
  patient,
  onClose,
}: {
  open: boolean;
  patient: PatientSummary;
  onClose: () => void;
}) {
  const { navigate } = useRouter();
  const toast = useToast();
  const doctors = useApi((signal) => api('/doctors', doctorListSchema, { signal }), [], open);
  const [doctorId, setDoctorId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const appt = await api('/appointments/walk-in', appointmentSchema, {
        method: 'POST',
        idempotent: true,
        body: { patientId: patient.id, doctorId },
      });
      toast.success(
        `Walk-in registered${appt.tokenNo !== null ? `: token ${String(appt.tokenNo)}` : ''}.`,
      );
      onClose();
      navigate('/queue');
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} title="Walk-in visit (checked in now)" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="stack">
        {doctors.state === 'error' ? <ErrorBanner message={doctors.error} /> : null}
        <SelectInput
          label="Doctor"
          required
          placeholder={doctors.data ? 'Select a doctor…' : 'Loading…'}
          value={doctorId}
          onChange={(e) => {
            setDoctorId(e.target.value);
          }}
          options={(doctors.data?.items ?? [])
            .filter((d) => d.active)
            .map((d) => ({
              value: d.id,
              label: `${d.fullName} — ${d.departmentName} (${formatPaise(d.consultationFeePaise)})`,
            }))}
        />
        {error ? <ErrorBanner message={error} /> : null}
        <div className="modal-footer">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy} disabled={doctorId === ''}>
            Register walk-in
          </Button>
        </div>
      </form>
    </Modal>
  );
}
