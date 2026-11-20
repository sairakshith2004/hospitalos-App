import {
  chartSchema,
  encounterSchema,
  labOrderSchema,
  labTestListSchema,
  medicineListSchema,
  prescriptionSchema,
  type Encounter,
  type Medicine,
} from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';
import { z } from 'zod';

import { api, ApiError, messageOf } from '../../lib/api';
import { addDays, formatDate, formatDateTime, formatPaise, humanize } from '../../lib/format';
import { Link, useRouter } from '../../lib/router';
import { useApi } from '../../lib/useApi';
import { usePermissions, useSession } from '../../session/session';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  ErrorBanner,
  Notice,
  PageHeader,
  SelectInput,
  Spinner,
  StatusBadge,
  TextArea,
  TextInput,
} from '../../ui/core';
import { ConfirmDialog, Modal } from '../../ui/dialog';
import { PatientBanner } from '../../ui/patient';
import { Tabs } from '../../ui/tabs';
import { useToast } from '../../ui/toast';
import { ChartView } from '../patients/ChartView';

/**
 * The doctor's consultation workspace. Everything written here is attributed to the signed-in
 * doctor and audited by the server. HospitalOS records the doctor's decisions; it does not suggest
 * diagnoses or treatments.
 */
export default function Consultation({ params }: { params: Record<string, string> }) {
  const id = params.id ?? '';
  const { can } = usePermissions();
  const toast = useToast();
  const { navigate } = useRouter();
  const encounter = useApi((signal) => api(`/encounters/${id}`, encounterSchema, { signal }), [id]);
  const patientId = encounter.data?.patientId ?? '';
  const chart = useApi(
    (signal) => api(`/patients/${patientId}/chart`, chartSchema, { signal }),
    [patientId],
    patientId !== '',
  );
  const [tab, setTab] = useState('notes');
  const [confirm, setConfirm] = useState<'complete' | 'error' | null>(null);

  if (encounter.state === 'error')
    return <ErrorBanner message={encounter.error} onRetry={encounter.reload} />;
  if (encounter.data === undefined) return <Spinner />;
  const e = encounter.data;
  const writable = can('encounter:write') && e.status === 'in_progress';
  const activeAllergies = chart.data?.allergies.filter((a) => a.status === 'active') ?? [];
  const refresh = () => {
    encounter.reload();
    chart.reload();
  };

  return (
    <>
      <PageHeader
        title={`Consultation ${e.encounterNo}`}
        subtitle={
          <>
            <StatusBadge status={e.status} /> Started {formatDateTime(e.startedAt)}
            {e.completedAt ? ` · completed ${formatDateTime(e.completedAt)}` : ''}
          </>
        }
        actions={
          can('encounter:write') ? (
            <>
              {e.status === 'in_progress' ? (
                <Button
                  variant="primary"
                  onClick={() => {
                    setConfirm('complete');
                  }}
                >
                  Complete consultation
                </Button>
              ) : null}
              {e.status !== 'entered_in_error' ? (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setConfirm('error');
                  }}
                >
                  Entered in error
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      />
      {chart.data ? (
        <PatientBanner patient={chart.data.patient} allergies={activeAllergies} />
      ) : null}
      {e.chiefComplaint ? <Notice>Chief complaint: {e.chiefComplaint}</Notice> : null}
      <Tabs
        tabs={[
          { id: 'notes', label: 'Notes & diagnoses' },
          {
            id: 'orders',
            label: `Orders (${String((e.prescriptions?.length ?? 0) + (e.labOrders?.length ?? 0))})`,
          },
          { id: 'history', label: 'Patient history' },
        ]}
        active={tab}
        onChange={setTab}
      />
      {tab === 'notes' ? (
        <div className="grid-2">
          <NotesCard
            encounter={e}
            writable={writable}
            canAddendum={can('encounter:write') && e.status === 'completed'}
            onSaved={refresh}
          />
          <DiagnosesCard encounter={e} writable={writable} onSaved={refresh} />
        </div>
      ) : tab === 'orders' ? (
        <div className="grid-2">
          <PrescriptionCard
            encounter={e}
            writable={writable && can('prescription:create')}
            allergies={activeAllergies}
            onSaved={refresh}
          />
          <LabCard encounter={e} writable={writable && can('lab_order:create')} onSaved={refresh} />
          {can('followup:recommend') ? (
            <FollowUpCard encounter={e} writable={e.status !== 'entered_in_error'} />
          ) : null}
        </div>
      ) : chart.data ? (
        <ChartView chart={chart.data} />
      ) : chart.state === 'error' ? (
        <ErrorBanner message={chart.error} />
      ) : (
        <Spinner />
      )}
      <ConfirmDialog
        open={confirm !== null}
        title={
          confirm === 'complete' ? 'Complete consultation' : 'Mark consultation as entered in error'
        }
        message={
          confirm === 'complete'
            ? 'Notes can no longer be edited after completion; corrections are added as addenda. Charges are added to the patient’s invoice.'
            : 'Use this only when the consultation was recorded against the wrong patient or visit. The record is kept and flagged.'
        }
        confirmLabel={confirm === 'complete' ? 'Complete' : 'Mark entered in error'}
        danger={confirm === 'error'}
        requireReason={confirm === 'error'}
        onConfirm={async (reason) => {
          if (confirm === 'complete') {
            await api(`/encounters/${e.id}/complete`, encounterSchema, { method: 'POST' });
            toast.success('Consultation completed.');
            refresh();
          } else {
            await api(`/encounters/${e.id}/entered-in-error`, z.undefined(), {
              method: 'POST',
              body: { reason },
            });
            toast.success('Consultation flagged as entered in error.');
            navigate('/queue');
          }
        }}
        onClose={() => {
          setConfirm(null);
        }}
      />
    </>
  );
}

function NotesCard({
  encounter,
  writable,
  canAddendum,
  onSaved,
}: {
  encounter: Encounter;
  writable: boolean;
  canAddendum: boolean;
  onSaved: () => void;
}) {
  const [kind, setKind] = useState<string>(canAddendum ? 'addendum' : 'symptoms');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (ev: SyntheticEvent) => {
    ev.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/encounters/${encounter.id}/notes`, encounterSchema, {
        method: 'POST',
        body: { kind: canAddendum ? 'addendum' : kind, body: body.trim() },
      });
      setBody('');
      onSaved();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Clinical notes">
      {encounter.notes.length === 0 ? <EmptyState title="No notes yet." /> : null}
      {encounter.notes.map((n) => (
        <p key={n.id} className="note">
          <span className="note-kind">{humanize(n.kind)}</span> {n.body}
          <span className="muted">
            {' '}
            — {n.author}, {formatDateTime(n.createdAt)}
          </span>
        </p>
      ))}
      {writable || canAddendum ? (
        <form onSubmit={(ev) => void submit(ev)} className="stack">
          {writable ? (
            <SelectInput
              label="Note type"
              value={kind}
              onChange={(ev) => {
                setKind(ev.target.value);
              }}
              options={[
                { value: 'symptoms', label: 'Symptoms / history' },
                { value: 'observation', label: 'Examination / observation' },
                { value: 'plan', label: 'Treatment plan' },
              ]}
            />
          ) : (
            <p className="muted">
              The consultation is complete. Corrections are added as an addendum.
            </p>
          )}
          <TextArea
            label={canAddendum ? 'Addendum' : 'Note'}
            required
            maxLength={5000}
            rows={4}
            value={body}
            onChange={(ev) => {
              setBody(ev.target.value);
            }}
          />
          {error ? <ErrorBanner message={error} /> : null}
          <Button type="submit" variant="primary" busy={busy} disabled={body.trim() === ''}>
            {canAddendum ? 'Add addendum' : 'Save note'}
          </Button>
        </form>
      ) : null}
    </Card>
  );
}

function DiagnosesCard({
  encounter,
  writable,
  onSaved,
}: {
  encounter: Encounter;
  writable: boolean;
  onSaved: () => void;
}) {
  const [description, setDescription] = useState('');
  const [code, setCode] = useState('');
  const [primary, setPrimary] = useState(encounter.diagnoses.length === 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (ev: SyntheticEvent) => {
    ev.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/encounters/${encounter.id}/diagnoses`, encounterSchema, {
        method: 'POST',
        body: {
          description: description.trim(),
          isPrimary: primary,
          ...(code.trim() ? { code: code.trim() } : {}),
        },
      });
      setDescription('');
      setCode('');
      setPrimary(false);
      onSaved();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Diagnoses (as documented by the doctor)">
      {encounter.diagnoses.length === 0 ? (
        <EmptyState title="No diagnosis documented." />
      ) : (
        <ul className="plain-list">
          {encounter.diagnoses.map((d) => (
            <li key={d.id}>
              {d.isPrimary ? <Badge tone="accent">Primary</Badge> : null} {d.description}
              {d.code ? <span className="mono"> ({d.code})</span> : null}
            </li>
          ))}
        </ul>
      )}
      {writable ? (
        <form onSubmit={(ev) => void submit(ev)} className="stack">
          <TextInput
            label="Diagnosis"
            required
            maxLength={300}
            value={description}
            onChange={(ev) => {
              setDescription(ev.target.value);
            }}
          />
          <TextInput
            label="Code (optional, e.g. ICD-10)"
            maxLength={20}
            value={code}
            onChange={(ev) => {
              setCode(ev.target.value);
            }}
          />
          <Checkbox
            label="Primary diagnosis"
            checked={primary}
            onChange={(ev) => {
              setPrimary(ev.target.checked);
            }}
          />
          {error ? <ErrorBanner message={error} /> : null}
          <Button type="submit" variant="primary" busy={busy} disabled={description.trim() === ''}>
            Add diagnosis
          </Button>
        </form>
      ) : null}
    </Card>
  );
}

type RxLine = {
  medicine: Medicine;
  dose: string;
  frequency: string;
  route: string;
  durationDays: string;
  qty: string;
  substitutionAllowed: boolean;
  instructions: string;
};

const ROUTES = [
  'oral',
  'topical',
  'iv',
  'im',
  'sc',
  'inhalation',
  'ophthalmic',
  'otic',
  'nasal',
] as const;

function PrescriptionCard({
  encounter,
  writable,
  allergies,
  onSaved,
}: {
  encounter: Encounter;
  writable: boolean;
  allergies: readonly { substance: string }[];
  onSaved: () => void;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [lines, setLines] = useState<RxLine[]>([]);
  const [notes, setNotes] = useState('');
  const [ack, setAck] = useState(false);
  const [needsAck, setNeedsAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const search = useApi(
    (signal) => api('/medicines', medicineListSchema, { query: { q: q.trim() }, signal }),
    [q],
    open && q.trim().length >= 2,
  );

  const add = (m: Medicine) => {
    setLines((ls) => [
      ...ls,
      {
        medicine: m,
        dose: '',
        frequency: '',
        route: ROUTES.some((r) => r === m.route) ? m.route : 'oral',
        durationDays: '',
        qty: '',
        substitutionAllowed: false,
        instructions: '',
      },
    ]);
    setQ('');
  };
  const update = (i: number, patch: Partial<RxLine>) => {
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  };
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/encounters/${encounter.id}/prescriptions`, prescriptionSchema, {
        method: 'POST',
        body: {
          allergyAcknowledged: ack,
          ...(notes.trim() ? { notes: notes.trim() } : {}),
          items: lines.map((l) => ({
            stockItemId: l.medicine.stockItemId,
            dose: l.dose.trim(),
            frequency: l.frequency.trim(),
            route: l.route,
            qtyPrescribed: Number(l.qty),
            substitutionAllowed: l.substitutionAllowed,
            ...(l.durationDays ? { durationDays: Number(l.durationDays) } : {}),
            ...(l.instructions.trim() ? { instructions: l.instructions.trim() } : {}),
          })),
        },
      });
      toast.success('Prescription issued. Pharmacy can see it now.');
      setLines([]);
      setNotes('');
      setAck(false);
      setNeedsAck(false);
      setOpen(false);
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && /allerg/i.test(err.message)) setNeedsAck(true);
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  const valid =
    lines.length > 0 &&
    lines.every(
      (l) =>
        l.dose.trim() && l.frequency.trim() && Number.isInteger(Number(l.qty)) && Number(l.qty) > 0,
    );

  return (
    <Card
      title="Prescriptions"
      actions={
        writable ? (
          <Button
            onClick={() => {
              setOpen(true);
            }}
          >
            New prescription
          </Button>
        ) : undefined
      }
    >
      {(encounter.prescriptions ?? []).length === 0 ? (
        <EmptyState title="No prescriptions in this consultation." />
      ) : (
        <ul className="plain-list">
          {(encounter.prescriptions ?? []).map((p) => (
            <li key={p.id}>
              <Link to={`/pharmacy/prescriptions/${p.id}`} className="mono">
                {p.rxNo}
              </Link>{' '}
              <StatusBadge status={p.status} /> {p.itemCount} item(s) · {formatDateTime(p.issuedAt)}
            </li>
          ))}
        </ul>
      )}
      <Modal
        open={open}
        title="New prescription"
        onClose={() => {
          setOpen(false);
        }}
        wide
      >
        <div className="stack">
          {allergies.length > 0 ? (
            <Notice tone="danger">
              Recorded allergies: {allergies.map((a) => a.substance).join(', ')}
            </Notice>
          ) : null}
          <TextInput
            label="Find medicine (brand or ingredient)"
            value={q}
            onChange={(ev) => {
              setQ(ev.target.value);
            }}
          />
          {search.data && q.trim().length >= 2 ? (
            <ul className="pick-list">
              {search.data.items.slice(0, 8).map((m) => (
                <li key={m.stockItemId}>
                  <button
                    type="button"
                    onClick={() => {
                      add(m);
                    }}
                  >
                    <strong>{m.brandName}</strong> {m.dosageForm} ·{' '}
                    {m.ingredients
                      .map((x) => `${x.name} ${String(x.strength)}${x.unit}`)
                      .join(' + ')}
                    {' · '}
                    {m.availableQty > 0 ? (
                      `${String(m.availableQty)} ${m.baseUnit} in stock`
                    ) : (
                      <span className="text-danger">out of stock</span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {lines.map((l, i) => (
            <fieldset key={`${l.medicine.stockItemId}-${String(i)}`} className="rx-line">
              <legend>
                {l.medicine.brandName} ({l.medicine.dosageForm}){' '}
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    setLines((ls) => ls.filter((_, j) => j !== i));
                  }}
                >
                  Remove
                </button>
              </legend>
              <div className="form-grid form-grid-4">
                <TextInput
                  label="Dose"
                  required
                  placeholder="1 tablet"
                  value={l.dose}
                  onChange={(ev) => {
                    update(i, { dose: ev.target.value });
                  }}
                />
                <TextInput
                  label="Frequency"
                  required
                  placeholder="twice daily"
                  value={l.frequency}
                  onChange={(ev) => {
                    update(i, { frequency: ev.target.value });
                  }}
                />
                <SelectInput
                  label="Route"
                  value={l.route}
                  onChange={(ev) => {
                    update(i, { route: ev.target.value });
                  }}
                  options={ROUTES.map((r) => ({ value: r, label: humanize(r) }))}
                />
                <TextInput
                  label="Days"
                  type="number"
                  min={1}
                  max={365}
                  value={l.durationDays}
                  onChange={(ev) => {
                    update(i, { durationDays: ev.target.value });
                  }}
                />
                <TextInput
                  label={`Quantity (${l.medicine.baseUnit})`}
                  type="number"
                  min={1}
                  max={1000}
                  required
                  value={l.qty}
                  onChange={(ev) => {
                    update(i, { qty: ev.target.value });
                  }}
                />
                <TextInput
                  label="Instructions"
                  maxLength={300}
                  value={l.instructions}
                  onChange={(ev) => {
                    update(i, { instructions: ev.target.value });
                  }}
                />
              </div>
              <Checkbox
                label="Generic substitution allowed"
                checked={l.substitutionAllowed}
                onChange={(ev) => {
                  update(i, { substitutionAllowed: ev.target.checked });
                }}
              />
            </fieldset>
          ))}
          <TextArea
            label="Notes for the pharmacist"
            maxLength={1000}
            value={notes}
            onChange={(ev) => {
              setNotes(ev.target.value);
            }}
          />
          {needsAck || allergies.length > 0 ? (
            <Checkbox
              label="I have reviewed the recorded allergies and still want to prescribe these medicines."
              checked={ack}
              onChange={(ev) => {
                setAck(ev.target.checked);
              }}
            />
          ) : null}
          {error ? <ErrorBanner message={error} /> : null}
          <div className="modal-footer">
            <Button
              onClick={() => {
                setOpen(false);
              }}
            >
              Cancel
            </Button>
            <Button variant="primary" busy={busy} disabled={!valid} onClick={() => void submit()}>
              Issue prescription
            </Button>
          </div>
        </div>
      </Modal>
    </Card>
  );
}

function LabCard({
  encounter,
  writable,
  onSaved,
}: {
  encounter: Encounter;
  writable: boolean;
  onSaved: () => void;
}) {
  const toast = useToast();
  const tests = useApi((signal) => api('/lab-tests', labTestListSchema, { signal }), [], writable);
  const [testId, setTestId] = useState('');
  const [priority, setPriority] = useState('routine');
  const [notes, setNotes] = useState('');
  const [confirming, setConfirming] = useState(false);
  const test = tests.data?.items.find((t) => t.id === testId);
  return (
    <Card title="Laboratory orders">
      {(encounter.labOrders ?? []).length === 0 ? (
        <EmptyState title="No tests ordered." />
      ) : (
        <ul className="plain-list">
          {(encounter.labOrders ?? []).map((o) => (
            <li key={o.id}>
              <span className="mono">{o.orderNo}</span> {o.testName}{' '}
              <StatusBadge status={o.status} />
              {o.priority === 'urgent' ? <StatusBadge status="urgent" /> : null}
              {o.status === 'verified' ? (
                <span className="muted"> — result in Patient history</span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {writable ? (
        <div className="stack">
          <SelectInput
            label="Test"
            placeholder={tests.data ? 'Select a test…' : 'Loading…'}
            value={testId}
            onChange={(ev) => {
              setTestId(ev.target.value);
            }}
            options={(tests.data?.items ?? []).map((t) => ({
              value: t.id,
              label: `${t.name} (${t.sampleType}) — ${formatPaise(t.pricePaise)}`,
            }))}
          />
          <SelectInput
            label="Priority"
            value={priority}
            onChange={(ev) => {
              setPriority(ev.target.value);
            }}
            options={[
              { value: 'routine', label: 'Routine' },
              { value: 'urgent', label: 'Urgent' },
            ]}
          />
          <TextArea
            label="Clinical notes for the laboratory"
            maxLength={500}
            value={notes}
            onChange={(ev) => {
              setNotes(ev.target.value);
            }}
          />
          <Button
            variant="primary"
            disabled={testId === ''}
            onClick={() => {
              setConfirming(true);
            }}
          >
            Order test
          </Button>
        </div>
      ) : null}
      <ConfirmDialog
        open={confirming}
        title="Order laboratory test"
        message={
          test
            ? `${test.name} (${priority}). The charge of ${formatPaise(test.pricePaise)} is added to the invoice.`
            : ''
        }
        confirmLabel="Order"
        onConfirm={async () => {
          await api(`/encounters/${encounter.id}/lab-orders`, labOrderSchema, {
            method: 'POST',
            body: { testId, priority, ...(notes.trim() ? { clinicalNotes: notes.trim() } : {}) },
          });
          toast.success('Test ordered. The laboratory can see it now.');
          setTestId('');
          setNotes('');
          onSaved();
        }}
        onClose={() => {
          setConfirming(false);
        }}
      />
    </Card>
  );
}

function FollowUpCard({ encounter, writable }: { encounter: Encounter; writable: boolean }) {
  const toast = useToast();
  const { state } = useSession();
  const today =
    state.status === 'signed-in' && state.hospital
      ? state.hospital.today
      : new Date().toISOString().slice(0, 10);
  const [reason, setReason] = useState('');
  const [instructions, setInstructions] = useState('');
  const [from, setFrom] = useState(addDays(today, 7));
  const [to, setTo] = useState(addDays(today, 14));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (ev: SyntheticEvent) => {
    ev.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/encounters/${encounter.id}/follow-ups`, z.object({ id: z.string() }), {
        method: 'POST',
        body: {
          reason: reason.trim(),
          dueFrom: from,
          dueTo: to,
          ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
        },
      });
      toast.success(
        `Follow-up recommended for ${formatDate(from)} – ${formatDate(to)}. Reception will book it.`,
      );
      setReason('');
      setInstructions('');
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  if (!writable) return null;
  return (
    <Card title="Recommend follow-up">
      <form onSubmit={(ev) => void submit(ev)} className="stack">
        <TextInput
          label="Reason"
          required
          maxLength={300}
          value={reason}
          onChange={(ev) => {
            setReason(ev.target.value);
          }}
        />
        <div className="form-grid">
          <TextInput
            label="Due from"
            type="date"
            required
            min={today}
            value={from}
            onChange={(ev) => {
              setFrom(ev.target.value);
            }}
          />
          <TextInput
            label="Due by"
            type="date"
            required
            min={from}
            value={to}
            onChange={(ev) => {
              setTo(ev.target.value);
            }}
          />
        </div>
        <TextArea
          label="Instructions for the patient"
          maxLength={500}
          value={instructions}
          onChange={(ev) => {
            setInstructions(ev.target.value);
          }}
        />
        {error ? <ErrorBanner message={error} /> : null}
        <Button type="submit" variant="primary" busy={busy} disabled={reason.trim() === ''}>
          Recommend follow-up
        </Button>
      </form>
    </Card>
  );
}
