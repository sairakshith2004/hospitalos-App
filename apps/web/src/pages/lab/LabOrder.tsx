import { labOrderSchema, labTestListSchema, type LabOrder as Order } from '@hospitalos/contracts';
import { useState } from 'react';

import { api, messageOf } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { Link } from '../../lib/router';
import { useApi } from '../../lib/useApi';
import { usePermissions, useUser } from '../../session/session';
import {
  Button,
  Card,
  ErrorBanner,
  Notice,
  PageHeader,
  Spinner,
  StatusBadge,
  TextInput,
} from '../../ui/core';
import { ConfirmDialog } from '../../ui/dialog';
import { useToast } from '../../ui/toast';

const STEPS = ['ordered', 'sample_collected', 'in_process', 'resulted', 'verified'] as const;

/**
 * One order through the laboratory: collect (with a unique sample barcode) → process → enter
 * results → verify by a different person → visible to the doctor. Each step is recorded with who
 * did it and when.
 */
export default function LabOrder({ params }: { params: Record<string, string> }) {
  const id = params.id ?? '';
  const { can } = usePermissions();
  const user = useUser();
  const toast = useToast();
  const order = useApi((signal) => api(`/lab-orders/${id}`, labOrderSchema, { signal }), [id]);
  const tests = useApi((signal) => api('/lab-tests', labTestListSchema, { signal }), []);
  const [barcode, setBarcode] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reject, setReject] = useState<'sample' | 'results' | null>(null);

  if (order.state === 'error') return <ErrorBanner message={order.error} onRetry={order.reload} />;
  if (order.data === undefined) return <Spinner />;
  const o = order.data;
  const params2 = tests.data?.items.find((t) => t.id === o.test.id)?.parameters ?? [];
  const step = async (path: string, body?: unknown, done?: string) => {
    setBusy(true);
    setError(null);
    try {
      await api(`/lab-orders/${o.id}/${path}`, labOrderSchema, { method: 'POST', body });
      if (done) toast.success(done);
      order.reload();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  const ownResults = o.resultedBy === user.id;

  return (
    <>
      <PageHeader
        title={`${o.test.name} · ${o.orderNo}`}
        subtitle={
          <>
            <StatusBadge status={o.status} />{' '}
            {o.priority === 'urgent' ? <StatusBadge status="urgent" /> : null} Ordered{' '}
            {formatDateTime(o.orderedAt)}
          </>
        }
      />
      <Card>
        <p>
          <Link to={`/patients/${o.patient.id}`}>
            <strong>{o.patient.name}</strong>
          </Link>{' '}
          <span className="mono">{o.patient.mrn}</span> · sample: {o.test.sampleType}
          {o.sampleBarcode ? (
            <>
              {' '}
              · barcode <span className="mono">{o.sampleBarcode}</span>
            </>
          ) : null}
        </p>
        <ol className="stepper" aria-label="Progress">
          {STEPS.map((s) => {
            const current = STEPS.findIndex((x) => x === o.status);
            const reached = current >= 0 && STEPS.indexOf(s) <= current;
            return (
              <li
                key={s}
                className={reached ? 'done' : ''}
                aria-current={o.status === s ? 'step' : undefined}
              >
                {s.replace(/_/g, ' ')}
              </li>
            );
          })}
        </ol>
        {o.status === 'cancelled' ? (
          <Notice tone="warning">This order was cancelled.</Notice>
        ) : null}
      </Card>
      {error ? <ErrorBanner message={error} /> : null}
      {o.status === 'ordered' && can('lab:process') ? (
        <Card title="Collect sample">
          <div className="toolbar">
            <TextInput
              label="Sample barcode / identifier"
              required
              hint="Scan or type the label on the tube (4–40 letters, digits or dashes)"
              value={barcode}
              onChange={(e) => {
                setBarcode(e.target.value);
              }}
            />
            <Button
              variant="primary"
              busy={busy}
              disabled={barcode.trim().length < 4}
              onClick={() => void step('collect', { barcode: barcode.trim() }, 'Sample collected.')}
            >
              Record collection
            </Button>
          </div>
        </Card>
      ) : null}
      {o.status === 'sample_collected' && can('lab:process') ? (
        <Card title="Processing">
          <div className="row-actions">
            <Button
              variant="primary"
              busy={busy}
              onClick={() => void step('process', undefined, 'Processing started.')}
            >
              Start processing
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setReject('sample');
              }}
            >
              Reject sample
            </Button>
          </div>
        </Card>
      ) : null}
      {o.status === 'in_process' && can('lab_result:enter') ? (
        <Card title="Enter results">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Parameter</th>
                  <th scope="col">Result</th>
                  <th scope="col">Unit</th>
                  <th scope="col">Reference</th>
                </tr>
              </thead>
              <tbody>
                {params2.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <label htmlFor={`r-${p.id}`}>{p.name}</label>
                    </td>
                    <td>
                      <input
                        id={`r-${p.id}`}
                        className="input input-sm"
                        value={values[p.id] ?? ''}
                        onChange={(e) => {
                          setValues({ ...values, [p.id]: e.target.value });
                        }}
                      />
                    </td>
                    <td>{p.unit ?? ''}</td>
                    <td>
                      {p.refLow !== null || p.refHigh !== null
                        ? `${String(p.refLow ?? '')} – ${String(p.refHigh ?? '')}`
                        : (p.refText ?? '')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="form-actions">
            <Button
              variant="primary"
              busy={busy}
              disabled={params2.some((p) => (values[p.id] ?? '').trim() === '')}
              onClick={() =>
                void step(
                  'results',
                  {
                    results: params2.map((p) => {
                      const v = (values[p.id] ?? '').trim();
                      const n = Number(v);
                      return v !== '' && Number.isFinite(n) && /^-?\d+(\.\d+)?$/.test(v)
                        ? { parameterId: p.id, valueNum: n }
                        : { parameterId: p.id, valueText: v };
                    }),
                  },
                  'Results saved. Another technician must verify them.',
                )
              }
            >
              Save results
            </Button>
          </div>
        </Card>
      ) : null}
      {o.results.length > 0 ? <ResultsCard order={o} /> : null}
      {o.status === 'resulted' && can('lab_result:verify') ? (
        <Card title="Verification">
          {ownResults ? (
            <Notice tone="warning">
              You entered these results. A different person must verify them.
            </Notice>
          ) : (
            <div className="row-actions">
              <Button
                variant="primary"
                busy={busy}
                onClick={() =>
                  void step('verify', undefined, 'Results verified and published to the doctor.')
                }
              >
                Verify and publish
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setReject('results');
                }}
              >
                Return for correction
              </Button>
            </div>
          )}
        </Card>
      ) : null}
      <ConfirmDialog
        open={reject !== null}
        title={reject === 'sample' ? 'Reject sample' : 'Return results for correction'}
        message={
          reject === 'sample'
            ? 'A new sample will need to be collected.'
            : 'The results go back to the technician to be re-entered.'
        }
        confirmLabel={reject === 'sample' ? 'Reject sample' : 'Return results'}
        danger
        requireReason
        onConfirm={async (reason) => {
          await api(
            `/lab-orders/${o.id}/${reject === 'sample' ? 'reject-sample' : 'reject-results'}`,
            labOrderSchema,
            { method: 'POST', body: { reason } },
          );
          toast.success('Recorded.');
          order.reload();
        }}
        onClose={() => {
          setReject(null);
        }}
      />
    </>
  );
}

function ResultsCard({ order }: { order: Order }) {
  return (
    <Card title={order.status === 'verified' ? 'Verified results' : 'Results (not yet verified)'}>
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Parameter</th>
            <th scope="col">Result</th>
            <th scope="col">Unit</th>
            <th scope="col">Reference</th>
            <th scope="col">Flag</th>
          </tr>
        </thead>
        <tbody>
          {order.results.map((r) => (
            <tr key={r.parameterId}>
              <td>{r.parameter}</td>
              <td>{r.valueNum ?? r.valueText ?? ''}</td>
              <td>{r.unit ?? ''}</td>
              <td>
                {r.refLow !== null || r.refHigh !== null
                  ? `${String(r.refLow ?? '')} – ${String(r.refHigh ?? '')}`
                  : ''}
              </td>
              <td>{r.flag ? <StatusBadge status={r.flag} /> : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
