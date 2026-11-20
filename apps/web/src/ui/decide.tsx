import { useState } from 'react';

import { Button } from './core';
import { ConfirmDialog } from './dialog';

/** Approve / reject buttons with a confirmation (reject asks for a reason). */
export function DecisionButtons({
  label,
  onDecide,
}: {
  label: string;
  onDecide: (decision: 'approve' | 'reject', note: string) => Promise<void>;
}) {
  const [pending, setPending] = useState<'approve' | 'reject' | null>(null);
  return (
    <>
      <div className="row-actions">
        <Button
          variant="primary"
          onClick={() => {
            setPending('approve');
          }}
        >
          Approve
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            setPending('reject');
          }}
        >
          Reject
        </Button>
      </div>
      <ConfirmDialog
        open={pending !== null}
        title={pending === 'approve' ? `Approve ${label}` : `Reject ${label}`}
        message={
          pending === 'approve'
            ? 'Your decision is recorded with your name.'
            : 'Say why it is rejected; the requester is notified.'
        }
        confirmLabel={pending === 'approve' ? 'Approve' : 'Reject'}
        danger={pending === 'reject'}
        requireReason={pending === 'reject'}
        onConfirm={(note) => onDecide(pending ?? 'reject', note)}
        onClose={() => {
          setPending(null);
        }}
      />
    </>
  );
}

/** A horizontal bar for report tables (value relative to the largest in the set; real data only). */
export function Bar({ value, max, label }: { value: number; max: number; label: string }) {
  const pct = max > 0 ? Math.max(1, Math.round((value / max) * 100)) : 0;
  return (
    <div className="bar" role="img" aria-label={label}>
      <span className="bar-fill" style={{ width: `${String(pct)}%` }} />
    </div>
  );
}
