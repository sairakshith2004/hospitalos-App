import { forgotPasswordResponseSchema } from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';

import { api, apiVoid, messageOf } from '../../lib/api';
import { Button, ErrorBanner, Notice, TextInput } from '../../ui/core';

/**
 * Password reset. On hospital installations the usual path is administrator-assisted (AD-M-033):
 * an administrator sets a temporary password that must be changed at next sign-in. Where the
 * hospital has configured email, an 8-digit code can also be requested here.
 */
export function ForgotPassword({ onBack }: { onBack: () => void }) {
  const [step, setStep] = useState<'request' | 'code' | 'done'>('request');
  const [identifier, setIdentifier] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const request = async (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/auth/password/forgot', forgotPasswordResponseSchema, {
        method: 'POST',
        body: { identifier: identifier.trim() },
      });
      setStep('code');
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  const reset = async (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiVoid('/auth/password/reset', {
        method: 'POST',
        body: { identifier: identifier.trim(), code: code.trim(), newPassword: password },
      });
      setStep('done');
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <h1>Reset your password</h1>
        <Notice>
          The quickest way is to ask your administrator for a temporary password; you will choose a
          new one when you sign in. If your hospital has email set up, you can request a code below.
        </Notice>
        {step === 'request' ? (
          <form onSubmit={(e) => void request(e)} className="stack">
            <TextInput
              label="Username or email"
              required
              value={identifier}
              onChange={(e) => {
                setIdentifier(e.target.value);
              }}
            />
            {error ? <ErrorBanner message={error} /> : null}
            <Button type="submit" variant="primary" busy={busy}>
              Send code
            </Button>
          </form>
        ) : step === 'code' ? (
          <form onSubmit={(e) => void reset(e)} className="stack">
            <Notice tone="success">
              If the account exists and has an email address, a code has been sent. It expires soon.
            </Notice>
            <TextInput
              label="8-digit code"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
              }}
            />
            <TextInput
              label="New password"
              type="password"
              autoComplete="new-password"
              hint="At least 12 characters"
              minLength={12}
              required
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
              }}
            />
            {error ? <ErrorBanner message={error} /> : null}
            <Button type="submit" variant="primary" busy={busy}>
              Set new password
            </Button>
          </form>
        ) : (
          <Notice tone="success">Your password was changed. Sign in with the new password.</Notice>
        )}
        <button type="button" className="link-btn" onClick={onBack}>
          Back to sign in
        </button>
      </div>
    </div>
  );
}
