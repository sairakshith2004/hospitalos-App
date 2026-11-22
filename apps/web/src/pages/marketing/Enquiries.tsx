import {
  campaignListSchema,
  departmentListSchema,
  ENQUIRY_SOURCES,
  enquiryListSchema,
  enquirySchema,
  patientSearchResultSchema,
  type Enquiry,
} from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';

import { api, messageOf } from '../../lib/api';
import { formatDate, formatDateTime, humanize } from '../../lib/format';
import { Link } from '../../lib/router';
import { useApi } from '../../lib/useApi';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  ErrorBanner,
  Notice,
  PageHeader,
  SelectInput,
  Spinner,
  StatusBadge,
  TextArea,
  TextInput,
  Toolbar,
} from '../../ui/core';
import { Modal } from '../../ui/dialog';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

/** Enquiries and referrals. HospitalOS never sends messages; contact attempts need recorded consent. */
export default function Enquiries() {
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const list = useApi(
    (s) =>
      api('/enquiries', enquiryListSchema, { query: { status: status || undefined }, signal: s }),
    [status],
  );
  return (
    <>
      <PageHeader
        title="Enquiries & referrals"
        actions={
          <Button
            variant="primary"
            onClick={() => {
              setCreating(true);
            }}
          >
            New enquiry
          </Button>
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
            options={['new', 'contacted', 'converted', 'lost'].map((s) => ({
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
            caption="Enquiries"
            searchText={(q) => `${q.name} ${q.phone ?? ''} ${q.referrer ?? ''} ${q.interest ?? ''}`}
            rows={list.data.items}
            rowKey={(q) => q.id}
            empty="No enquiries."
            onRowClick={(q) => {
              setSelected(q.id);
            }}
            columns={[
              {
                key: 'at',
                header: 'Received',
                render: (q) => formatDateTime(q.createdAt),
                sortValue: (q) => q.createdAt,
              },
              { key: 'n', header: 'Name', render: (q) => q.name },
              {
                key: 'src',
                header: 'Source',
                render: (q) =>
                  `${humanize(q.source)}${q.campaign ? ` · ${q.campaign.name}` : ''}${q.referrer ? ` · ${q.referrer}` : ''}`,
              },
              {
                key: 'i',
                header: 'Interest',
                render: (q) => q.interest ?? q.departmentName ?? '—',
              },
              {
                key: 'c',
                header: 'Consent',
                render: (q) =>
                  q.consentToContact ? (
                    <Badge tone="success">May contact</Badge>
                  ) : (
                    <Badge tone="neutral">No consent</Badge>
                  ),
              },
              { key: 's', header: 'Status', render: (q) => <StatusBadge status={q.status} /> },
            ]}
          />
        )}
      </Card>
      <NewEnquiry
        open={creating}
        onClose={() => {
          setCreating(false);
        }}
        onSaved={() => {
          toast.success('Enquiry recorded.');
          list.reload();
        }}
      />
      <EnquiryDialog
        id={selected}
        onClose={() => {
          setSelected(null);
        }}
        onChanged={list.reload}
      />
    </>
  );
}

function NewEnquiry({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const campaigns = useApi((s) => api('/campaigns', campaignListSchema, { signal: s }), [], open);
  const departments = useApi(
    (s) => api('/departments', departmentListSchema, { signal: s }),
    [],
    open,
  );
  const empty = {
    name: '',
    phone: '',
    email: '',
    source: 'walk_in',
    referrer: '',
    campaignId: '',
    departmentCode: '',
    interest: '',
    notes: '',
    consent: false,
  };
  const [v, setV] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof empty) => (e: { target: { value: string } }) => {
    setV({ ...v, [k]: e.target.value });
  };
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const opt = (
      k: 'phone' | 'email' | 'referrer' | 'campaignId' | 'departmentCode' | 'interest' | 'notes',
    ) => (v[k].trim() ? { [k]: v[k].trim() } : {});
    try {
      await api('/enquiries', enquirySchema, {
        method: 'POST',
        body: {
          name: v.name.trim(),
          source: v.source,
          consentToContact: v.consent,
          ...opt('phone'),
          ...opt('email'),
          ...opt('referrer'),
          ...opt('campaignId'),
          ...opt('departmentCode'),
          ...opt('interest'),
          ...opt('notes'),
        },
      });
      setV(empty);
      onSaved();
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} title="New enquiry" onClose={onClose} wide>
      <form onSubmit={(e) => void submit(e)} className="stack">
        <div className="form-grid">
          <TextInput label="Name" required value={v.name} onChange={set('name')} />
          <TextInput
            label="Phone"
            inputMode="numeric"
            value={v.phone}
            onChange={set('phone')}
            hint="Phone or email is required"
          />
          <TextInput label="Email" type="email" value={v.email} onChange={set('email')} />
          <SelectInput
            label="Source"
            value={v.source}
            onChange={set('source')}
            options={ENQUIRY_SOURCES.map((s) => ({ value: s, label: humanize(s) }))}
          />
          {v.source === 'campaign' ? (
            <SelectInput
              label="Campaign"
              required
              placeholder="Select…"
              value={v.campaignId}
              onChange={set('campaignId')}
              options={(campaigns.data?.items ?? []).map((c) => ({ value: c.id, label: c.name }))}
            />
          ) : null}
          {v.source === 'referral' ? (
            <TextInput label="Referred by" value={v.referrer} onChange={set('referrer')} />
          ) : null}
          <SelectInput
            label="Department of interest"
            placeholder="Not specified"
            value={v.departmentCode}
            onChange={set('departmentCode')}
            options={(departments.data?.items ?? [])
              .filter((d) => d.isClinical)
              .map((d) => ({ value: d.code, label: d.name }))}
          />
          <TextInput label="Interest" value={v.interest} onChange={set('interest')} />
        </div>
        <TextArea label="Notes" value={v.notes} onChange={set('notes')} />
        <Checkbox
          label="The person agreed to be contacted by the hospital about this enquiry."
          checked={v.consent}
          onChange={(e) => {
            setV({ ...v, consent: e.target.checked });
          }}
        />
        {error ? <ErrorBanner message={error} /> : null}
        <div className="modal-footer">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function EnquiryDialog({
  id,
  onClose,
  onChanged,
}: {
  id: string | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const e = useApi(
    (s) => api(`/enquiries/${id ?? ''}`, enquirySchema, { signal: s }),
    [id],
    id !== null,
  );
  const [note, setNote] = useState('');
  const [outcome, setOutcome] = useState('');
  const [due, setDue] = useState('');
  const [q, setQ] = useState('');
  const patients = useApi(
    (s) => api('/patients', patientSearchResultSchema, { query: { q: q.trim() }, signal: s }),
    [q],
    q.trim().length >= 2,
  );
  const [error, setError] = useState<string | null>(null);
  const act = async (fn: () => Promise<Enquiry>, done: string) => {
    setError(null);
    try {
      await fn();
      toast.success(done);
      e.reload();
      onChanged();
    } catch (err) {
      setError(messageOf(err));
    }
  };
  const x = e.data;
  return (
    <Modal open={id !== null} title={x ? `Enquiry — ${x.name}` : 'Enquiry'} onClose={onClose} wide>
      {x === undefined ? (
        <Spinner />
      ) : (
        <div className="stack">
          <p>
            {x.phone ?? ''} {x.email ?? ''} · {humanize(x.source)} ·{' '}
            <StatusBadge status={x.status} /> ·{' '}
            {x.consentToContact ? (
              <Badge tone="success">May contact</Badge>
            ) : (
              <Badge tone="neutral">No consent to contact</Badge>
            )}
          </p>
          {x.convertedPatientId ? (
            <Notice tone="success">
              Converted: <Link to={`/patients/${x.convertedPatientId}`}>open patient record</Link>
            </Notice>
          ) : null}
          {x.notes ? <p className="message-body">{x.notes}</p> : null}
          <div className="row-actions">
            {!x.consentToContact ? (
              <Button
                onClick={() =>
                  void act(
                    () =>
                      api(`/enquiries/${x.id}`, enquirySchema, {
                        method: 'PATCH',
                        body: { consentToContact: true },
                      }),
                    'Consent recorded.',
                  )
                }
              >
                Record consent to contact
              </Button>
            ) : null}
            {x.status !== 'lost' && x.status !== 'converted' ? (
              <Button
                variant="ghost"
                onClick={() =>
                  void act(
                    () =>
                      api(`/enquiries/${x.id}`, enquirySchema, {
                        method: 'PATCH',
                        body: { status: 'lost' },
                      }),
                    'Marked as lost.',
                  )
                }
              >
                Mark lost
              </Button>
            ) : null}
          </div>
          <h3>Follow-ups</h3>
          {x.followUps.length === 0 ? (
            <p className="muted">None yet.</p>
          ) : (
            <ul className="plain-list">
              {x.followUps.map((f) => (
                <li key={f.id}>
                  {formatDateTime(f.loggedAt)} · {f.note}
                  {f.outcome ? ` — ${humanize(f.outcome)}` : ''}
                  {f.dueDate ? ` · next ${formatDate(f.dueDate)}` : ''} · {f.loggedBy}
                </li>
              ))}
            </ul>
          )}
          <div className="form-grid">
            <TextInput
              label="Note"
              value={note}
              onChange={(ev) => {
                setNote(ev.target.value);
              }}
            />
            <SelectInput
              label="Contact outcome"
              placeholder="No contact made (planning note)"
              value={outcome}
              onChange={(ev) => {
                setOutcome(ev.target.value);
              }}
              options={['reached', 'no_answer', 'call_back', 'not_interested', 'booked'].map(
                (o) => ({ value: o, label: humanize(o) }),
              )}
            />
            <TextInput
              label="Next follow-up"
              type="date"
              value={due}
              onChange={(ev) => {
                setDue(ev.target.value);
              }}
            />
          </div>
          <div>
            <Button
              variant="primary"
              disabled={note.trim().length < 2}
              onClick={() =>
                void act(async () => {
                  const r = await api(`/enquiries/${x.id}/follow-ups`, enquirySchema, {
                    method: 'POST',
                    body: {
                      note: note.trim(),
                      ...(outcome ? { outcome } : {}),
                      ...(due ? { dueDate: due } : {}),
                    },
                  });
                  setNote('');
                  setOutcome('');
                  setDue('');
                  return r;
                }, 'Follow-up logged.')
              }
            >
              Log follow-up
            </Button>
          </div>
          {x.status !== 'converted' ? (
            <>
              <h3>Convert to patient</h3>
              <TextInput
                label="Find the registered patient"
                value={q}
                onChange={(ev) => {
                  setQ(ev.target.value);
                }}
                hint={
                  'Register the patient first (Patients → Register), then link the record here.'
                }
              />
              {patients.data && q.trim().length >= 2 ? (
                <ul className="pick-list">
                  {patients.data.items.slice(0, 6).map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        onClick={() =>
                          void act(
                            () =>
                              api(`/enquiries/${x.id}`, enquirySchema, {
                                method: 'PATCH',
                                body: { convertedPatientId: p.id },
                              }),
                            'Enquiry converted.',
                          )
                        }
                      >
                        {p.firstName} {p.lastName} · <span className="mono">{p.mrn}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          ) : null}
          {error ? <ErrorBanner message={error} /> : null}
        </div>
      )}
    </Modal>
  );
}
