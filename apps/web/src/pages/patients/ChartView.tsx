import type { chartSchema } from '@hospitalos/contracts';
import type { z } from 'zod';

import { formatDateTime, humanize } from '../../lib/format';
import { Link } from '../../lib/router';
import { Badge, Card, EmptyState, StatusBadge } from '../../ui/core';
import { DataTable } from '../../ui/table';

type Chart = z.infer<typeof chartSchema>;

/** The clinical record as documented by staff. Read-only; no automated interpretation. */
export function ChartView({ chart }: { chart: Chart }) {
  return (
    <div className="stack">
      <Card title="Allergies">
        {chart.allergies.length === 0 ? (
          <EmptyState title="No allergies recorded." />
        ) : (
          <ul className="plain-list">
            {chart.allergies.map((a) => (
              <li key={a.id}>
                <Badge tone={a.status === 'active' ? 'danger' : 'neutral'}>{a.substance}</Badge>{' '}
                {humanize(a.severity)}
                {a.reaction ? ` — ${a.reaction}` : ''} · recorded {formatDateTime(a.recordedAt)}
                {a.status !== 'active' ? ' (inactive)' : ''}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="Vital signs">
        <DataTable
          rows={chart.vitals}
          rowKey={(v) => v.id}
          empty="No vital signs recorded."
          columns={[
            {
              key: 'at',
              header: 'Recorded',
              render: (v) => formatDateTime(v.recordedAt),
              sortValue: (v) => v.recordedAt,
            },
            { key: 'by', header: 'By', render: (v) => v.recordedBy },
            {
              key: 'bp',
              header: 'BP (mmHg)',
              render: (v) =>
                v.bpSys !== null ? `${String(v.bpSys)}/${String(v.bpDia ?? '')}` : '—',
            },
            { key: 'pulse', header: 'Pulse', render: (v) => v.pulse ?? '—' },
            { key: 'temp', header: 'Temp (°C)', render: (v) => v.tempC ?? '—' },
            { key: 'spo2', header: 'SpO₂ (%)', render: (v) => v.spo2 ?? '—' },
            { key: 'rr', header: 'Resp. rate', render: (v) => v.respRate ?? '—' },
            { key: 'wt', header: 'Weight (kg)', render: (v) => v.weightKg ?? '—' },
            { key: 'ht', header: 'Height (cm)', render: (v) => v.heightCm ?? '—' },
          ]}
        />
      </Card>
      <Card title="Consultations">
        {chart.encounters.length === 0 ? (
          <EmptyState title="No consultations yet." />
        ) : (
          <div className="stack">
            {chart.encounters.map((e) => (
              <article key={e.id} className="record">
                <header className="record-header">
                  <Link to={`/encounters/${e.id}`} className="mono">
                    {e.encounterNo}
                  </Link>
                  <StatusBadge status={e.status} />
                  <span className="muted">{formatDateTime(e.startedAt)}</span>
                </header>
                {e.chiefComplaint ? (
                  <p>
                    <strong>Chief complaint:</strong> {e.chiefComplaint}
                  </p>
                ) : null}
                {e.diagnoses.length > 0 ? (
                  <p>
                    <strong>Diagnoses:</strong>{' '}
                    {e.diagnoses
                      .map(
                        (d) =>
                          `${d.description}${d.code ? ` (${d.code})` : ''}${d.isPrimary ? ' — primary' : ''}`,
                      )
                      .join('; ')}
                  </p>
                ) : null}
                {e.notes.map((n) => (
                  <p key={n.id} className="note">
                    <span className="note-kind">{humanize(n.kind)}</span> {n.body}
                    <span className="muted">
                      {' '}
                      — {n.author}, {formatDateTime(n.createdAt)}
                    </span>
                  </p>
                ))}
              </article>
            ))}
          </div>
        )}
      </Card>
      <Card title="Verified laboratory results">
        {chart.labResults.length === 0 ? (
          <EmptyState title="No verified results." />
        ) : (
          <div className="stack">
            {chart.labResults.map((r) => (
              <article key={r.orderId} className="record">
                <header className="record-header">
                  <strong>{r.testName}</strong>
                  <span className="mono">{r.orderNo}</span>
                  <span className="muted">verified {formatDateTime(r.verifiedAt)}</span>
                </header>
                <table className="table table-compact">
                  <thead>
                    <tr>
                      <th scope="col">Parameter</th>
                      <th scope="col">Result</th>
                      <th scope="col">Unit</th>
                      <th scope="col">Flag</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.results.map((x) => (
                      <tr key={x.parameter}>
                        <td>{x.parameter}</td>
                        <td>{x.value}</td>
                        <td>{x.unit ?? ''}</td>
                        <td>{x.flag ? <StatusBadge status={x.flag} /> : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </article>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
