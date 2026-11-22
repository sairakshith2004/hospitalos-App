import type { PatientSummary } from '@hospitalos/contracts';

import { formatDate, humanize } from '../lib/format';
import { Link } from '../lib/router';

import { Badge } from './core';

/** The identity strip shown on every patient-specific screen (MRN first, never just a name). */
export function PatientBanner({
  patient,
  allergies,
}: {
  patient: Pick<
    PatientSummary,
    'id' | 'mrn' | 'firstName' | 'lastName' | 'ageYears' | 'sex' | 'dob'
  > &
    Partial<Pick<PatientSummary, 'phone' | 'bloodGroup'>>;
  allergies?: readonly { substance: string; severity: string }[] | undefined;
}) {
  return (
    <div className="patient-banner" aria-label="Patient">
      <div className="patient-id">
        <Link to={`/patients/${patient.id}`} className="patient-name">
          {patient.firstName} {patient.lastName}
        </Link>
        <span className="mono">{patient.mrn}</span>
      </div>
      <div className="patient-facts">
        <span>
          {patient.ageYears} y · {humanize(patient.sex)}
        </span>
        <span>DOB {formatDate(patient.dob)}</span>
        {patient.bloodGroup ? <span>Blood {patient.bloodGroup}</span> : null}
        {patient.phone ? <span>{patient.phone}</span> : null}
      </div>
      {allergies !== undefined ? (
        <div className="patient-allergies">
          {allergies.length === 0 ? (
            <Badge tone="neutral">No known allergies recorded</Badge>
          ) : (
            allergies.map((a) => (
              <Badge key={a.substance} tone="danger">
                Allergy: {a.substance} ({a.severity})
              </Badge>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
