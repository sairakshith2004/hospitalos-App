import { followUpListSchema, type followUpSchema } from '@hospitalos/contracts';
import { useState } from 'react';
import { z } from 'zod';

import { api } from '../../lib/api';
import { formatDate, humanize } from '../../lib/format';
import { Link } from '../../lib/router';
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
import { ConfirmDialog } from '../../ui/dialog';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

type FollowUp = z.infer<typeof followUpSchema>;

/** Follow-ups recommended by doctors; reception books them into real appointments. */
export default function FollowUps() {
  const { can } = usePermissions();
  const toast = useToast();
  const [status, setStatus] = useState('pending');
  const [cancel, setCancel] = useState<FollowUp | null>(null);
  const list = useApi(
    (signal) =>
      api('/follow-ups', followUpListSchema, { query: { status: status || undefined }, signal }),
    [status],
  );
  return (
    <>
      <PageHeader
        title="Follow-ups"
        subtitle="Recommended by doctors at the end of a consultation."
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
            options={['pending', 'booked', 'completed', 'missed', 'cancelled'].map((s) => ({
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
            caption="Follow-ups"
            searchLabel="Filter by patient or MRN"
            searchText={(f) => `${f.patient.name} ${f.patient.mrn} ${f.reason}`}
            rows={list.data.items}
            rowKey={(f) => f.id}
            empty="No follow-ups."
            columns={[
              {
                key: 'patient',
                header: 'Patient',
                render: (f) => <Link to={`/patients/${f.patient.id}`}>{f.patient.name}</Link>,
                sortValue: (f) => f.patient.name,
              },
              {
                key: 'mrn',
                header: 'MRN',
                render: (f) => <span className="mono">{f.patient.mrn}</span>,
              },
              { key: 'reason', header: 'Reason', render: (f) => f.reason },
              {
                key: 'window',
                header: 'Due',
                render: (f) => `${formatDate(f.dueFrom)} – ${formatDate(f.dueTo)}`,
                sortValue: (f) => f.dueFrom,
              },
              {
                key: 'timing',
                header: 'Timing',
                render: (f) => (f.timing === 'none' ? '—' : <StatusBadge status={f.timing} />),
              },
              { key: 'status', header: 'Status', render: (f) => <StatusBadge status={f.status} /> },
              {
                key: 'act',
                header: 'Actions',
                render: (f) =>
                  f.status === 'pending' ? (
                    <div className="row-actions">
                      {can('followup:schedule') && can('appointment:book') ? (
                        <Link
                          className="btn btn-primary"
                          to={`/appointments/new?patientId=${f.patient.id}&followUpId=${f.id}${f.targetDoctorId ? `&doctorId=${f.targetDoctorId}` : ''}`}
                        >
                          Book
                        </Link>
                      ) : null}
                      <Button
                        variant="ghost"
                        onClick={() => {
                          setCancel(f);
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : null,
              },
            ]}
          />
        )}
      </Card>
      <ConfirmDialog
        open={cancel !== null}
        title="Cancel follow-up"
        message={cancel ? `${cancel.patient.name}: ${cancel.reason}` : ''}
        confirmLabel="Cancel follow-up"
        danger
        requireReason
        onConfirm={async (reason) => {
          await api(`/follow-ups/${cancel?.id ?? ''}/cancel`, z.undefined(), {
            method: 'POST',
            body: { reason },
          });
          toast.success('Follow-up cancelled.');
          list.reload();
        }}
        onClose={() => {
          setCancel(null);
        }}
      />
    </>
  );
}
