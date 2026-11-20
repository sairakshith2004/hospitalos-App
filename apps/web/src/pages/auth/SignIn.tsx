import { useState, type SyntheticEvent } from 'react';

import { ApiError, messageOf } from '../../lib/api';
import { useSession } from '../../session/session';
import { Button, ErrorBanner, Notice, TextInput } from '../../ui/core';

import { ForgotPassword } from './ForgotPassword';

export function SignIn({ expired }: { expired: boolean }) {
  const { signIn } = useSession();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgot, setForgot] = useState(false);

  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(username.trim(), password);
    } catch (err) {
      setPassword('');
      setError(
        err instanceof ApiError && err.status === 401
          ? 'The username or password is not correct, or the account is locked or disabled.'
          : messageOf(err),
      );
    } finally {
      setBusy(false);
    }
  };

  if (forgot)
    return (
      <ForgotPassword
        onBack={() => {
          setForgot(false);
        }}
      />
    );

  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={(e) => void submit(e)} aria-labelledby="signin-title">
        <div className="auth-brand">
          <span className="brand-mark" aria-hidden="true" />
          <div>
            <h1 id="signin-title">HospitalOS</h1>
            <p>Sign in to your hospital workstation</p>
          </div>
        </div>
        {expired ? (
          <Notice tone="warning">Your session ended. Sign in again to continue.</Notice>
        ) : null}
        <TextInput
          label="Username"
          autoComplete="username"
          autoFocus
          required
          value={username}
          onChange={(e) => {
            setUsername(e.target.value);
          }}
        />
        <TextInput
          label="Password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
          }}
        />
        {error ? <ErrorBanner message={error} /> : null}
        <Button type="submit" variant="primary" busy={busy} className="btn-block">
          Sign in
        </Button>
        <button
          type="button"
          className="link-btn"
          onClick={() => {
            setForgot(true);
          }}
        >
          Forgot your password?
        </button>
        <p className="auth-foot">
          Authorised hospital staff only. Activity is recorded in the audit trail.
        </p>
      </form>
    </div>
  );
}
