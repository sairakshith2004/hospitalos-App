import {
  hospitalInfoSchema,
  type CurrentUser,
  type Permission,
  type WebSession,
} from '@hospitalos/contracts';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { z } from 'zod';

import { api, onSessionChange, refreshSession, signIn, signOut } from '../lib/api';

type Hospital = z.infer<typeof hospitalInfoSchema>;

type SessionState =
  | Readonly<{ status: 'loading' }>
  | Readonly<{ status: 'signed-out'; reason?: 'expired' }>
  | Readonly<{ status: 'signed-in'; user: CurrentUser; hospital: Hospital | null }>;

type SessionApi = Readonly<{
  state: SessionState;
  signIn: (username: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** After the forced password change: re-read the user (mustChangePassword is now false). */
  reloadUser: () => Promise<void>;
}>;

const SessionContext = createContext<SessionApi | null>(null);

/**
 * Who is signed in. On page load it asks the server to restore the session from the HttpOnly
 * cookie, so a refresh keeps the user signed in without any token in browser storage.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>({ status: 'loading' });

  useEffect(() => {
    let wasSignedIn = false;
    const apply = (session: WebSession | null) => {
      if (session === null) {
        setState(
          wasSignedIn ? { status: 'signed-out', reason: 'expired' } : { status: 'signed-out' },
        );
        wasSignedIn = false;
        return;
      }
      wasSignedIn = true;
      setState((prev) => ({
        status: 'signed-in',
        user: session.user,
        hospital: prev.status === 'signed-in' ? prev.hospital : null,
      }));
      void api('/hospital', hospitalInfoSchema)
        .then((hospital) => {
          setState((prev) => (prev.status === 'signed-in' ? { ...prev, hospital } : prev));
        })
        .catch(() => undefined);
    };
    const off = onSessionChange(apply);
    void refreshSession().then((s) => {
      if (s === null)
        setState((prev) => (prev.status === 'loading' ? { status: 'signed-out' } : prev));
    });
    return off;
  }, []);

  const value = useMemo<SessionApi>(
    () => ({
      state,
      signIn: async (username, password) => {
        await signIn(username, password);
      },
      signOut: async () => {
        await signOut();
        setState({ status: 'signed-out' });
      },
      reloadUser: async () => {
        await refreshSession();
      },
    }),
    [state],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionApi {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession outside SessionProvider');
  return ctx;
}

/** The signed-in user (pages behind the shell only). */
export function useUser(): CurrentUser {
  const { state } = useSession();
  if (state.status !== 'signed-in') throw new Error('useUser without a session');
  return state.user;
}

/** UI-only permission checks. The server enforces every permission independently. */
export function usePermissions() {
  const user = useUser();
  return useMemo(() => {
    const held = new Set<Permission>(user.permissions);
    return {
      can: (p: Permission) => held.has(p),
      canAny: (ps: readonly Permission[]) => ps.length === 0 || ps.some((p) => held.has(p)),
    };
  }, [user.permissions]);
}
