import { readyResponseSchema, systemHealthSchema } from '@hospitalos/contracts';

import { api } from '../../lib/api';
import { formatCount, formatDateTime } from '../../lib/format';
import { useApi } from '../../lib/useApi';
import { Button, Card, DetailList, ErrorBanner, Notice, PageHeader, Spinner } from '../../ui/core';

/** Application and database health as seen by the server. Backups are run on the server (backup.bat). */
export default function System() {
  const h = useApi((s) => api('/admin/system', systemHealthSchema, { signal: s }), []);
  const ready = useApi(async (s) => {
    const res = await fetch('/api/ready', { signal: s });
    return {
      status: res.status,
      body: readyResponseSchema.safeParse(await res.json().catch(() => null)),
    };
  }, []);
  if (h.state === 'error') return <ErrorBanner message={h.error} onRetry={h.reload} />;
  if (h.data === undefined) return <Spinner />;
  const d = h.data;
  const hours = Math.floor(d.uptimeSeconds / 3600);
  return (
    <>
      <PageHeader
        title="System health"
        actions={
          <Button
            onClick={() => {
              h.reload();
              ready.reload();
            }}
          >
            Refresh
          </Button>
        }
      />
      <div className="grid-2">
        <Card title="Application">
          <DetailList
            items={[
              ['HospitalOS version', d.version],
              ['Node.js', d.nodeVersion],
              [
                'Up for',
                `${String(hours)} h ${String(Math.floor((d.uptimeSeconds % 3600) / 60))} min`,
              ],
              ['Server time', `${formatDateTime(d.serverTime)} IST`],
              [
                'Readiness',
                ready.data
                  ? ready.data.status === 200
                    ? 'Ready'
                    : `Not ready (HTTP ${String(ready.data.status)})`
                  : 'Checking…',
              ],
            ]}
          />
        </Card>
        <Card title="Database">
          <DetailList
            items={[
              ['Database', d.database.name],
              ['PostgreSQL', d.database.serverVersion],
              ['Size', `${(d.database.sizeBytes / 1024 / 1024).toFixed(1)} MB`],
              ['Migrations applied', String(d.database.migrations)],
              ['Patients', formatCount(d.counts.patients)],
              ['Staff accounts', formatCount(d.counts.users)],
              ['Audit events', formatCount(d.counts.auditEvents)],
            ]}
          />
        </Card>
      </div>
      <Notice>
        Backups, restores and the full health check run on the HospitalOS server computer:
        backup.bat, restore.bat and health-check.bat (see the operator guide).
      </Notice>
    </>
  );
}
