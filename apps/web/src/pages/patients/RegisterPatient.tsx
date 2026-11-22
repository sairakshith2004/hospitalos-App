import {
  duplicateWarningSchema,
  hospitalInfoSchema,
  patientSummarySchema,
} from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';
import type { z } from 'zod';

import { api, ApiError, messageOf } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { Link, useRouter } from '../../lib/router';
import { Button, Card, Checkbox, ErrorBanner, Notice, PageHeader } from '../../ui/core';
import { useApi } from '../../lib/useApi';
import { useToast } from '../../ui/toast';

import { EMPTY_PATIENT, fieldErrors, patientBody, PatientFields } from './PatientForm';

type Candidate = z.infer<typeof duplicateWarningSchema>['candidates'][number];

export default function RegisterPatient() {
  const { navigate } = useRouter();
  const toast = useToast();
  const [value, setValue] = useState(EMPTY_PATIENT);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<readonly Candidate[] | null>(null);
  const [busy, setBusy] = useState(false);
  const hospital = useApi((signal) => api('/hospital', hospitalInfoSchema, { signal }), []);
  const notice = hospital.data?.privacyNotice ?? null;
  const [acknowledged, setAcknowledged] = useState(false);

  const submit = async (confirmNotDuplicate: boolean) => {
    setBusy(true);
    setError(null);
    setErrors({});
    try {
      const patient = await api('/patients', patientSummarySchema, {
        method: 'POST',
        body: {
          ...patientBody(value),
          confirmNotDuplicate,
          ...(notice ? { privacyNoticeVersion: notice.version } : {}),
        },
      });
      toast.success(`Registered ${patient.firstName} ${patient.lastName} · ${patient.mrn}`);
      navigate(`/patients/${patient.id}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const parsed = duplicateWarningSchema.safeParse(err.body);
        if (parsed.success) {
          setCandidates(parsed.data.candidates);
          return;
        }
      }
      if (err instanceof ApiError && err.fields.length > 0) setErrors(fieldErrors(err.fields));
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (e: SyntheticEvent) => {
    e.preventDefault();
    setCandidates(null);
    void submit(false);
  };

  return (
    <>
      <PageHeader
        title="Register patient"
        subtitle="A unique MRN is assigned when the record is saved."
      />
      <Card>
        <form onSubmit={onSubmit} className="stack">
          <PatientFields value={value} onChange={setValue} errors={errors} />
          {notice ? (
            <Notice>
              <p>
                <strong>Privacy notice (version {notice.version})</strong> — read or give this to
                the patient.
              </p>
              <p className="message-body">{notice.text}</p>
              <Checkbox
                label="The patient (or their guardian) has been given the privacy notice and acknowledges it."
                checked={acknowledged}
                onChange={(e) => {
                  setAcknowledged(e.target.checked);
                }}
              />
            </Notice>
          ) : null}
          {candidates !== null ? (
            <Notice tone="warning">
              <p>
                <strong>Possible existing record.</strong> Open a match if it is the same person;
                register a new record only if you have checked they are different people.
              </p>
              <ul className="plain-list">
                {candidates.map((c) => (
                  <li key={c.id}>
                    <Link to={`/patients/${c.id}`}>
                      {c.name} · <span className="mono">{c.mrn}</span>
                    </Link>{' '}
                    — born {formatDate(c.dob)}, phone {c.phone} (
                    {c.reason === 'same_phone_and_dob'
                      ? 'same phone and date of birth'
                      : 'similar name, same date of birth'}
                    )
                  </li>
                ))}
              </ul>
              <Button variant="danger" busy={busy} onClick={() => void submit(true)}>
                These are different people — register a new record
              </Button>
            </Notice>
          ) : null}
          {error && candidates === null ? <ErrorBanner message={error} /> : null}
          <div className="form-actions">
            <Link to="/patients" className="btn btn-secondary">
              Cancel
            </Link>
            <Button
              type="submit"
              variant="primary"
              busy={busy && candidates === null}
              disabled={notice !== null && !acknowledged}
            >
              Register
            </Button>
          </div>
        </form>
      </Card>
    </>
  );
}
