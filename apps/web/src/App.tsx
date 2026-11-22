import { RouterProvider } from './lib/router';
import { ChangePasswordForm } from './pages/auth/ChangePassword';
import { SignIn } from './pages/auth/SignIn';
import { SessionProvider, useSession } from './session/session';
import { Shell } from './Shell';
import { Button, Spinner } from './ui/core';
import { ToastProvider } from './ui/toast';

function Gate() {
  const { state, reloadUser, signOut } = useSession();
  if (state.status === 'loading') {
    return (
      <div className="auth-page">
        <Spinner label="Connecting to HospitalOS…" />
      </div>
    );
  }
  if (state.status === 'signed-out') return <SignIn expired={state.reason === 'expired'} />;
  if (state.user.mustChangePassword) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <h1>Choose a new password</h1>
          <ChangePasswordForm forced onDone={() => void reloadUser()} />
          <Button variant="ghost" onClick={() => void signOut()}>
            Sign out
          </Button>
        </div>
      </div>
    );
  }
  return <Shell />;
}

export function App() {
  return (
    <ToastProvider>
      <SessionProvider>
        <RouterProvider>
          <Gate />
        </RouterProvider>
      </SessionProvider>
    </ToastProvider>
  );
}
