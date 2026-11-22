import {
  doctorListSchema,
  nurseAssignmentListSchema,
  type nurseAssignmentSchema,
  scheduleListSchema,
  staffListSchema,
} from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';
import { z } from 'zod';

import { api, messageOf } from '../../lib/api';
import { formatDate, hospitalToday } from '../../lib/format';
import { useApi } from '../../lib/useApi';
import { usePermissions, useSession } from '../../session/session';
import {
  Button,
  Card,
  ErrorBanner,
  PageHeader,
  SelectInput,
  Spinner,
  TextInput,
  Toolbar,
} from '../../ui/core';
import { ConfirmDialog } from '../../ui/dialog';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

const WEEKDAY = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Which nurse supports which doctor session. Nurses see their own sessions; managers assign. */
export default function NurseAssignments() {
  const { can } = usePermissions();
  const { state } = useSession();
  const toast = useToast();
  const manage = can('nurse_assignment:manage');
  const today =
    state.status === 'signed-in' && state.hospital ? state.hospital.today : hospitalToday();
  const [date, setDate] = useState(today);
  const [revoke, setRevoke] = useState<string | null>(null);
  const list = useApi(
    (signal) => api('/nurse-assignments', nurseAssignmentListSchema, { query: { date }, signal }),
    [date],
  );

  return (
    <>
      <PageHeader
        title={manage ? 'Nursing sessions' : 'My nursing sessions'}
        subtitle={formatDate(date)}
      />
      <Card>
        <Toolbar>
          <TextInput
            label="Date"
            type="date"
            value={date}
            onChange={(e) => {
              if (e.target.value) setDate(e.target.value);
            }}
          />
        </Toolbar>
        {list.state === 'error' ? (
          <ErrorBanner message={list.error} onRetry={list.reload} />
        ) : list.data === undefined ? (
          <Spinner />
        ) : (
          <DataTable
            rows={list.data.items}
            rowKey={(a) => a.id}
            empty="No sessions assigned for this date."
            columns={[
              {
                key: 'nurse',
                header: 'Nurse',
                render: (a) => a.nurseName,
                sortValue: (a) => a.nurseName,
              },
              {
                key: 'doctor',
                header: 'Doctor',
                render: (a) => a.doctorName,
                sortValue: (a) => a.doctorName,
              },
              {
                key: 'time',
                header: 'Session',
                render: (a) => `${a.startTime}–${a.endTime}`,
                sortValue: (a) => a.startTime,
              },
              ...(manage
                ? [
                    {
                      key: 'act',
                      header: 'Actions',
                      render: (a: z.infer<typeof nurseAssignmentSchema>) => (
                        <Button
                          variant="ghost"
                          onClick={() => {
                            setRevoke(a.id);
                          }}
                        >
                          Remove
                        </Button>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        )}
      </Card>
      {manage ? <AssignCard date={date} onSaved={list.reload} /> : null}
      <ConfirmDialog
        open={revoke !== null}
        title="Remove assignment"
        message="The nurse will no longer see this session's patients."
        confirmLabel="Remove"
        danger
        onConfirm={async () => {
          await api(`/nurse-assignments/${revoke ?? ''}/revoke`, z.unknown(), { method: 'POST' });
          toast.success('Assignment removed.');
          list.reload();
        }}
        onClose={() => {
          setRevoke(null);
        }}
      />
    </>
  );
}

function AssignCard({ date, onSaved }: { date: string; onSaved: () => void }) {
  const toast = useToast();
  const { can } = usePermissions();
  const staff = useApi(
    (signal) => api('/admin/staff', staffListSchema, { signal }),
    [],
    can('user:manage') || can('user:create') || can('user_role:assign'),
  );
  const doctors = useApi((signal) => api('/doctors', doctorListSchema, { signal }), []);
  const [nurse, setNurse] = useState('');
  const [doctor, setDoctor] = useState('');
  const [schedule, setSchedule] = useState('');
  const schedules = useApi(
    (signal) => api(`/doctors/${doctor}/schedules`, scheduleListSchema, { signal }),
    [doctor],
    doctor !== '',
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const weekday = ((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
  const nurses = (staff.data?.items ?? []).filter(
    (s) => s.roles.includes('NUR') && s.status === 'active',
  );
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/nurse-assignments', z.object({ id: z.string() }), {
        method: 'POST',
        body: { nurseUserId: nurse, doctorScheduleId: schedule, sessionDate: date },
      });
      toast.success('Nurse assigned.');
      setSchedule('');
      onSaved();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title={`Assign a nurse for ${formatDate(date)}`}>
      {staff.state === 'error' ? (
        <ErrorBanner message="The staff list is not available to your role; ask HR or an administrator to assign nurses." />
      ) : null}
      <form onSubmit={(e) => void submit(e)} className="form-grid">
        <SelectInput
          label="Nurse"
          required
          placeholder="Select…"
          value={nurse}
          onChange={(e) => {
            setNurse(e.target.value);
          }}
          options={nurses.map((n) => ({ value: n.id, label: n.fullName }))}
        />
        <SelectInput
          label="Doctor"
          required
          placeholder="Select…"
          value={doctor}
          onChange={(e) => {
            setDoctor(e.target.value);
            setSchedule('');
          }}
          options={(doctors.data?.items ?? []).map((d) => ({ value: d.id, label: d.fullName }))}
        />
        <SelectInput
          label="Session"
          required
          placeholder={doctor ? 'Select…' : 'Choose a doctor first'}
          value={schedule}
          onChange={(e) => {
            setSchedule(e.target.value);
          }}
          options={(schedules.data?.items ?? [])
            .filter((s) => s.active && s.weekday === weekday)
            .map((s) => ({
              value: s.id,
              label: `${WEEKDAY[s.weekday] ?? ''} ${s.startTime}–${s.endTime}`,
            }))}
        />
        {error ? <ErrorBanner message={error} /> : null}
        <div className="form-actions">
          <Button type="submit" variant="primary" busy={busy} disabled={!nurse || !schedule}>
            Assign
          </Button>
        </div>
      </form>
    </Card>
  );
}
