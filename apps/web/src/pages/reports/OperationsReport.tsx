import { operationsReportSchema } from '@hospitalos/contracts';
import { useState } from 'react';

import { api } from '../../lib/api';
import { addDays, formatDate, formatPaise, hospitalToday, humanize } from '../../lib/format';
import { useApi } from '../../lib/useApi';
import { Button, Card, ErrorBanner, PageHeader, Spinner, TextInput, Toolbar } from '../../ui/core';
import { Bar } from '../../ui/decide';
import { MetricCard, MetricGrid } from '../../ui/metric';
import { DataTable } from '../../ui/table';

/** Hospital activity for a date range. All values are computed from the database when you open it. */
export default function OperationsReport() {
  const today = hospitalToday();
  const [from, setFrom] = useState(addDays(today, -6));
  const [to, setTo] = useState(today);
  const r = useApi(
    (s) => api('/reports/operations', operationsReportSchema, { query: { from, to }, signal: s }),
    [from, to],
  );
  const maxVisits = Math.max(1, ...(r.data?.daily.map((d) => d.visits) ?? [0]));
  return (
    <>
      <PageHeader
        title="Operations report"
        subtitle={r.data ? `${formatDate(r.data.from)} – ${formatDate(r.data.to)}` : undefined}
        actions={
          <Button
            onClick={() => {
              window.print();
            }}
          >
            Print
          </Button>
        }
      />
      <Card>
        <Toolbar>
          <TextInput
            label="From"
            type="date"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
            }}
          />
          <TextInput
            label="To"
            type="date"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
            }}
          />
          <Button
            onClick={() => {
              setFrom(today);
              setTo(today);
            }}
          >
            Today
          </Button>
          <Button
            onClick={() => {
              setFrom(addDays(today, -6));
              setTo(today);
            }}
          >
            7 days
          </Button>
          <Button
            onClick={() => {
              setFrom(`${today.slice(0, 8)}01`);
              setTo(today);
            }}
          >
            This month
          </Button>
        </Toolbar>
      </Card>
      {r.state === 'error' ? (
        <ErrorBanner message={r.error} onRetry={r.reload} />
      ) : r.data === undefined ? (
        <Spinner />
      ) : (
        <>
          <MetricGrid>
            <MetricCard label="New registrations" value={r.data.registrations} />
            <MetricCard
              label="Visits (checked in)"
              value={r.data.daily.reduce((s, d) => s + d.visits, 0)}
            />
            <MetricCard
              label="Medicines dispensed"
              value={r.data.dispensing.units}
              hint={`${String(r.data.dispensing.count)} dispensings · ${formatPaise(r.data.dispensing.valuePaise)}`}
            />
            <MetricCard
              label="Average wait (check-in → consultation)"
              value={r.data.averageWaitMinutes ?? 0}
              hint={r.data.averageWaitMinutes === null ? 'No consultations in range' : 'minutes'}
            />
            <MetricCard
              label="Stock value (usable, at cost)"
              value={r.data.inventory.stockValuePaise}
              unit="paise"
            />
            <MetricCard
              label="Items at or below reorder level"
              value={r.data.inventory.lowStock}
              hint={`${String(r.data.inventory.items)} active items`}
            />
            <MetricCard label="Batches near expiry" value={r.data.inventory.expiringBatches} />
          </MetricGrid>
          <div className="grid-2">
            <Card title="Appointments by status">
              <DataTable
                rows={r.data.appointments}
                rowKey={(a) => a.status}
                empty="No appointments."
                columns={[
                  { key: 's', header: 'Status', render: (a) => humanize(a.status) },
                  { key: 'c', header: 'Count', align: 'right', render: (a) => a.count },
                ]}
              />
            </Card>
            <Card title="Visits by department">
              <DataTable
                rows={r.data.visitsByDepartment}
                rowKey={(a) => a.department}
                empty="No visits."
                columns={[
                  { key: 'd', header: 'Department', render: (a) => a.department },
                  { key: 'v', header: 'Visits', align: 'right', render: (a) => a.visits },
                ]}
              />
            </Card>
            <Card title="Completed consultations by doctor">
              <DataTable
                rows={r.data.consultationsByDoctor}
                rowKey={(a) => a.doctor}
                empty="None."
                columns={[
                  { key: 'd', header: 'Doctor', render: (a) => a.doctor },
                  { key: 'c', header: 'Completed', align: 'right', render: (a) => a.completed },
                ]}
              />
            </Card>
            <Card title="Laboratory orders by test">
              <DataTable
                rows={r.data.labOrdersByTest}
                rowKey={(a) => a.test}
                empty="None."
                columns={[
                  { key: 't', header: 'Test', render: (a) => a.test },
                  { key: 'o', header: 'Ordered', align: 'right', render: (a) => a.ordered },
                  { key: 'v', header: 'Verified', align: 'right', render: (a) => a.verified },
                ]}
              />
            </Card>
            <Card title="Staff activity (audited actions)">
              <DataTable
                rows={r.data.staffActivity}
                rowKey={(a) => a.name}
                empty="None."
                columns={[
                  { key: 'n', header: 'Staff member', render: (a) => a.name },
                  { key: 'e', header: 'Actions', align: 'right', render: (a) => a.events },
                ]}
              />
            </Card>
          </div>
          <Card title="Day by day">
            <DataTable
              rows={r.data.daily}
              rowKey={(d) => d.date}
              pageSize={31}
              columns={[
                { key: 'd', header: 'Date', render: (d) => formatDate(d.date) },
                {
                  key: 'r',
                  header: 'Registrations',
                  align: 'right',
                  render: (d) => d.registrations,
                },
                {
                  key: 'bar',
                  header: 'Visits',
                  width: '30%',
                  render: (d) => (
                    <Bar value={d.visits} max={maxVisits} label={`${String(d.visits)} visits`} />
                  ),
                },
                { key: 'v', header: '', align: 'right', render: (d) => d.visits },
                {
                  key: 'c',
                  header: 'Collected',
                  align: 'right',
                  render: (d) => formatPaise(d.collectedPaise),
                },
              ]}
            />
          </Card>
        </>
      )}
    </>
  );
}
