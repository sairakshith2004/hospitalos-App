import { patientSearchResultSchema } from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';

import { api } from '../../lib/api';
import { formatDate, humanize } from '../../lib/format';
import { Link, useRouter } from '../../lib/router';
import { useApi } from '../../lib/useApi';
import { usePermissions } from '../../session/session';
import { Button, Card, EmptyState, ErrorBanner, PageHeader, Spinner, Toolbar } from '../../ui/core';
import { DataTable } from '../../ui/table';

export default function PatientSearch() {
  const { location, navigate } = useRouter();
  const { can } = usePermissions();
  const q = location.search.get('q') ?? '';
  const [text, setText] = useState(q);
  const enabled = q.trim().length >= 2;
  const result = useApi(
    (signal) => api('/patients', patientSearchResultSchema, { query: { q }, signal }),
    [q],
    enabled,
  );

  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    navigate(`/patients?q=${encodeURIComponent(text.trim())}`, { replace: true });
  };

  return (
    <>
      <PageHeader
        title="Patients"
        subtitle="Search by name, phone number or MRN. Every search is recorded."
        actions={
          can('patient:create') ? (
            <Link to="/patients/new" className="btn btn-primary">
              Register patient
            </Link>
          ) : undefined
        }
      />
      <Card>
        <form onSubmit={submit}>
          <Toolbar>
            <label htmlFor="patient-q" className="sr-only">
              Search patients
            </label>
            <input
              id="patient-q"
              className="input input-lg"
              autoFocus
              placeholder="e.g. Ravi Kumar, 98450…, MRN-…"
              value={text}
              minLength={2}
              onChange={(e) => {
                setText(e.target.value);
              }}
            />
            <Button type="submit" variant="primary">
              Search
            </Button>
          </Toolbar>
        </form>
        {!enabled ? (
          <EmptyState title="Type at least 2 characters to search." />
        ) : result.state === 'error' ? (
          <ErrorBanner message={result.error} onRetry={result.reload} />
        ) : result.state === 'loading' ? (
          <Spinner label="Searching…" />
        ) : (
          <DataTable
            caption="Matching patients"
            rows={result.data.items}
            rowKey={(p) => p.id}
            empty="No patient matches. Check the spelling or register a new patient."
            onRowClick={(p) => {
              navigate(`/patients/${p.id}`);
            }}
            columns={[
              {
                key: 'mrn',
                header: 'MRN',
                render: (p) => <span className="mono">{p.mrn}</span>,
                sortValue: (p) => p.mrn,
              },
              {
                key: 'name',
                header: 'Name',
                render: (p) => (
                  <Link to={`/patients/${p.id}`}>
                    {p.firstName} {p.lastName}
                  </Link>
                ),
                sortValue: (p) => `${p.lastName} ${p.firstName}`,
              },
              {
                key: 'age',
                header: 'Age / sex',
                render: (p) => `${p.ageYears} y · ${humanize(p.sex)}`,
                sortValue: (p) => p.ageYears,
              },
              { key: 'dob', header: 'Date of birth', render: (p) => formatDate(p.dob) },
              { key: 'phone', header: 'Phone', render: (p) => p.phone },
              {
                key: 'created',
                header: 'Registered',
                render: (p) => formatDate(p.createdAt),
                sortValue: (p) => p.createdAt,
              },
            ]}
          />
        )}
      </Card>
    </>
  );
}
