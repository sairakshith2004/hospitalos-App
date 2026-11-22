import { hospitalInfoSchema, receiptSchema } from '@hospitalos/contracts';

import { api } from '../../lib/api';
import { formatDateTime, formatPaise } from '../../lib/format';
import { useApi } from '../../lib/useApi';
import { useSession } from '../../session/session';
import { Button, ErrorBanner, Spinner } from '../../ui/core';

/** Printable receipt (browser print → A5/A4 or receipt printer). */
export default function Receipt({ params }: { params: Record<string, string> }) {
  const id = params.paymentId ?? '';
  const { state } = useSession();
  const r = useApi((signal) => api(`/payments/${id}/receipt`, receiptSchema, { signal }), [id]);
  const profile = useApi((signal) => api('/hospital', hospitalInfoSchema, { signal }), []);
  if (r.state === 'error') return <ErrorBanner message={r.error} onRetry={r.reload} />;
  if (r.data === undefined) return <Spinner />;
  const x = r.data;
  const demo = state.status === 'signed-in' && state.user.isDemo;
  const hospital = profile.data ?? (state.status === 'signed-in' ? state.hospital : null);
  return (
    <div className="receipt-page">
      <div className="no-print form-actions">
        <Button
          variant="primary"
          onClick={() => {
            window.print();
          }}
        >
          Print receipt
        </Button>
      </div>
      <article className="receipt">
        <header>
          <h1>{hospital?.name ?? 'HospitalOS'}</h1>
          {hospital?.address ? <p>{hospital.address}</p> : null}
          {hospital?.phone || hospital?.registrationNo || hospital?.gstin ? (
            <p className="muted">
              {[
                hospital.phone,
                hospital.registrationNo ? `Reg. ${hospital.registrationNo}` : null,
                hospital.gstin ? `GSTIN ${hospital.gstin}` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          ) : null}
          <p>Payment receipt{demo ? ' — DEMO DATA, NOT A REAL RECEIPT' : ''}</p>
        </header>
        <dl className="details">
          <div className="details-row">
            <dt>Receipt no.</dt>
            <dd className="mono">{x.receiptNo}</dd>
          </div>
          <div className="details-row">
            <dt>Invoice no.</dt>
            <dd className="mono">{x.invoiceNo}</dd>
          </div>
          <div className="details-row">
            <dt>Patient</dt>
            <dd>
              {x.patient.name} ({x.patient.mrn})
            </dd>
          </div>
          <div className="details-row">
            <dt>Received</dt>
            <dd>{formatDateTime(x.receivedAt)} IST</dd>
          </div>
          <div className="details-row">
            <dt>Method</dt>
            <dd>{x.method.toUpperCase()}</dd>
          </div>
          <div className="details-row">
            <dt>Amount received</dt>
            <dd>
              <strong>{formatPaise(x.amountPaise)}</strong>
            </dd>
          </div>
          <div className="details-row">
            <dt>Balance after this payment</dt>
            <dd>{formatPaise(x.balancePaise)}</dd>
          </div>
        </dl>
        <footer>{hospital?.receiptFooter ?? 'Computer-generated receipt.'}</footer>
      </article>
    </div>
  );
}
