import {
  appointmentListSchema,
  doctorListSchema,
  encounterSchema,
  type Appointment,
} from '@hospitalos/contracts';
import { useEffect, useState } from 'react';

import { api, messageOf } from '../../lib/api';
import { formatTime, humanize } from '../../lib/format';
import { Link, useRouter } from '../../lib/router';
import { useApi } from '../../lib/useApi';
import { usePermissions } from '../../session/session';
import {
  Button,
  Card,
  ErrorBanner,
  PageHeader,
  SelectInput,
  Spinner,
  StatusBadge,
  Toolbar,
} from '../../ui/core';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

/**
 * Today's checked-in patients. Reception sees every doctor; a doctor sees their own queue; a nurse
 * sees the sessions they are assigned to (the server decides the scope). Refreshes every 30 s.
 */
export default function Queue() {
  const { can } = usePermissions();
  const { navigate } = useRouter();
  const toast = useToast();
  const [doctorId, setDoctorId] = useState('');
  const [starting, setStarting] = useState<string | null>(null);
  const seeAll = can('appointment:read_all');
  const doctors = useApi(
    (signal) => api('/doctors', doctorListSchema, { signal }),
    [],
    seeAll && can('schedule:read'),
  );
  const queue = useApi(
    (signal) =>
      api('/queue', appointmentListSchema, { query: { doctorId: doctorId || undefined }, signal }),
    [doctorId],
  );
  useEffect(() => {
    const t = window.setInterval(queue.reload, 30_000);
    return () => {
      window.clearInterval(t);
    };
  }, [queue.reload]);

  const start = async (a: Appointment) => {
    setStarting(a.id);
    try {
      const e = await api('/encounters', encounterSchema, {
        method: 'POST',
        body: { appointmentId: a.id },
      });
      navigate(`/encounters/${e.id}`);
    } catch (err) {
      toast.error(messageOf(err));
      queue.reload();
    } finally {
      setStarting(null);
    }
  };

  return (
    <>
      <PageHeader
        title="Patient queue"
        subtitle="Checked-in patients for today, in token order. Updates every 30 seconds."
        actions={<Button onClick={queue.reload}>Refresh</Button>}
      />
      <Card>
        {doctors.data ? (
          <Toolbar>
            <SelectInput
              label="Doctor"
              placeholder="All doctors"
              value={doctorId}
              onChange={(e) => {
                setDoctorId(e.target.value);
              }}
              options={doctors.data.items.map((d) => ({ value: d.id, label: d.fullName }))}
            />
          </Toolbar>
        ) : null}
        {queue.state === 'error' ? (
          <ErrorBanner message={queue.error} onRetry={queue.reload} />
        ) : queue.data === undefined ? (
          <Spinner />
        ) : (
          <DataTable
            caption="Queue"
            searchLabel="Filter by patient, MRN or doctor"
            searchText={(a) => `${a.patient.name} ${a.patient.mrn} ${a.doctor.name}`}
            rows={queue.data.items}
            rowKey={(a) => a.id}
            empty="Nobody is waiting."
            columns={[
              {
                key: 'token',
                header: 'Token',
                render: (a) => (a.tokenNo !== null ? <strong>{a.tokenNo}</strong> : '—'),
                sortValue: (a) => a.tokenNo ?? 0,
              },
              {
                key: 'patient',
                header: 'Patient',
                render: (a) => <Link to={`/patients/${a.patient.id}`}>{a.patient.name}</Link>,
              },
              {
                key: 'mrn',
                header: 'MRN',
                render: (a) => <span className="mono">{a.patient.mrn}</span>,
              },
              { key: 'doctor', header: 'Doctor', render: (a) => a.doctor.name },
              { key: 'kind', header: 'Type', render: (a) => humanize(a.kind) },
              { key: 'arrived', header: 'Arrived', render: (a) => formatTime(a.checkedInAt) },
              { key: 'status', header: 'Status', render: (a) => <StatusBadge status={a.status} /> },
              {
                key: 'actions',
                header: 'Actions',
                render: (a) => (
                  <div className="row-actions">
                    {can('vitals:record') && !can('encounter:write') ? (
                      <Link to={vitalsLink(a)} className="btn btn-primary">
                        Record vitals
                      </Link>
                    ) : null}
                    {can('encounter:write') && a.status === 'checked_in' ? (
                      <Button
                        variant="primary"
                        busy={starting === a.id}
                        onClick={() => void start(a)}
                      >
                        Start consultation
                      </Button>
                    ) : null}
                    {can('patient:read_clinical') &&
                    a.status === 'in_consultation' &&
                    a.encounterId ? (
                      <Link to={`/encounters/${a.encounterId}`} className="btn btn-secondary">
                        {can('encounter:write') ? 'Continue consultation' : 'Open consultation'}
                      </Link>
                    ) : null}
                    {can('vitals:record') && can('encounter:write') ? (
                      <Link to={vitalsLink(a)} className="btn btn-ghost">
                        Vitals
                      </Link>
                    ) : null}
                  </div>
                ),
              },
            ]}
          />
        )}
      </Card>
    </>
  );
}

function vitalsLink(a: Appointment): string {
  const q = new URLSearchParams({
    patientId: a.patient.id,
    visit: `${a.appointmentNo} · ${a.doctor.name}`,
  });
  return `/vitals/${a.id}?${q.toString()}`;
}
