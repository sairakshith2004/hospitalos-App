import { useState, type SyntheticEvent } from 'react';

import { apiVoid, messageOf } from '../../lib/api';
import { Button, ErrorBanner, Notice, TextInput } from '../../ui/core';

/** Own password change; also the forced screen after an administrator set a temporary password. */
export function ChangePasswordForm({ forced, onDone }: { forced: boolean; onDone: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (next !== confirm) {
      setError('The new passwords do not match.');
      return;
    }
    if (next.length < 12) {
      setError('Use at least 12 characters.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await apiVoid('/auth/password', {
        method: 'POST',
        body: { currentPassword: current, newPassword: next },
      });
      setCurrent('');
      setNext('');
      setConfirm('');
      onDone();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="stack" aria-label="Change password">
      {forced ? (
        <Notice tone="warning">
          Your account has a temporary password. Choose your own password to continue.
        </Notice>
      ) : null}
      <TextInput
        label="Current password"
        type="password"
        autoComplete="current-password"
        required
        value={current}
        onChange={(e) => {
          setCurrent(e.target.value);
        }}
      />
      <TextInput
        label="New password"
        type="password"
        autoComplete="new-password"
        hint="At least 12 characters. Do not reuse a password from another system."
        required
        value={next}
        onChange={(e) => {
          setNext(e.target.value);
        }}
      />
      <TextInput
        label="Repeat new password"
        type="password"
        autoComplete="new-password"
        required
        value={confirm}
        onChange={(e) => {
          setConfirm(e.target.value);
        }}
      />
      {error ? <ErrorBanner message={error} /> : null}
      <Button type="submit" variant="primary" busy={busy}>
        Change password
      </Button>
    </form>
  );
}
