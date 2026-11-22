import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiError, messageOf } from './api';

export type Loadable<T> =
  | Readonly<{ state: 'loading'; data: T | undefined; error: null }>
  | Readonly<{ state: 'ready'; data: T; error: null }>
  | Readonly<{ state: 'error'; data: T | undefined; error: string; status: number }>;

/**
 * Loads data with an abort on unmount/re-run and a `reload()` for after mutations. `deps`
 * re-runs the loader; pass `enabled: false` to wait (for example until a search has 2 letters).
 */
export function useApi<T>(
  load: (signal: AbortSignal) => Promise<T>,
  deps: readonly unknown[],
  enabled = true,
): Loadable<T> & { reload: () => void } {
  const [result, setResult] = useState<Loadable<T>>({
    state: 'loading',
    data: undefined,
    error: null,
  });
  const [tick, setTick] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setResult((r) => ({ state: 'loading', data: r.data, error: null }));
    loadRef
      .current(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setResult({ state: 'ready', data, error: null });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const status = error instanceof ApiError ? error.status : 0;
        setResult((r) => ({ state: 'error', data: r.data, error: messageOf(error), status }));
      });
    return () => {
      controller.abort();
    };
  }, [...deps, tick, enabled]);

  const reload = useCallback(() => {
    setTick((t) => t + 1);
  }, []);
  return { ...result, reload };
}

/** Runs a mutation with a busy flag and an error message; returns true on success. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError(messageOf(e));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, setError, run };
}
