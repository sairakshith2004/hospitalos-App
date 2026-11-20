import { errorEnvelopeSchema, webSessionSchema, type WebSession } from '@hospitalos/contracts';
import type { z } from 'zod';

/**
 * The browser's only door to the server. Same origin (the API serves this app), so no CORS.
 *
 * Token handling (AD-M-029): the access token lives in this module's memory only — never in
 * localStorage, sessionStorage or a readable cookie. The refresh token is an HttpOnly cookie the
 * page cannot read; `refreshSession()` trades it for a new access token after a reload or expiry.
 */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly body: unknown,
    readonly fields: readonly { path: string; message: string }[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type Listener = (session: WebSession | null) => void;

let accessToken: string | null = null;
let refreshing: Promise<WebSession | null> | null = null;
const listeners = new Set<Listener>();

export function onSessionChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function publish(session: WebSession | null): void {
  accessToken = session?.accessToken ?? null;
  for (const l of listeners) l(session);
}

const BASE_HEADERS = { 'X-App-Platform': 'web', 'X-HOS-CSRF': '1' } as const;

async function errorOf(res: Response): Promise<ApiError> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* not JSON */
  }
  const parsed = errorEnvelopeSchema.safeParse(body);
  if (parsed.success) {
    const e = parsed.data.error;
    return new ApiError(res.status, e.code, e.message, body, e.fields ?? []);
  }
  if (res.status === 0 || res.status >= 502)
    return new ApiError(res.status, 'UNREACHABLE', 'The HospitalOS server is not reachable.', body);
  return new ApiError(res.status, 'INTERNAL_ERROR', 'Something went wrong. Try again.', body);
}

async function cookieCall(path: string, body?: unknown): Promise<Response> {
  return fetch(`/api/v1/auth/web/${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      ...BASE_HEADERS,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/** Restores the session from the HttpOnly cookie (page load, or the access token expired). */
export function refreshSession(): Promise<WebSession | null> {
  refreshing ??= (async () => {
    try {
      const res = await cookieCall('refresh');
      if (!res.ok) {
        publish(null);
        return null;
      }
      const session = webSessionSchema.parse(await res.json());
      publish(session);
      return session;
    } catch {
      // Network failure: keep whatever we have; callers show the error.
      return null;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

export async function signIn(username: string, password: string): Promise<WebSession> {
  const res = await cookieCall('sessions', {
    username,
    password,
    deviceLabel: `Browser (${navigator.platform || 'workstation'})`.slice(0, 80),
  });
  if (!res.ok) throw await errorOf(res);
  const session = webSessionSchema.parse(await res.json());
  publish(session);
  return session;
}

export async function signOut(): Promise<void> {
  try {
    await cookieCall('logout');
  } finally {
    publish(null);
  }
}

export type RequestOptions = Readonly<{
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  /** Sends an Idempotency-Key so a retried click never records twice. */
  idempotent?: boolean;
  signal?: AbortSignal;
}>;

function urlOf(path: string, query?: RequestOptions['query']): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
  }
  const qs = params.toString();
  return `/api/v1${path}${qs ? `?${qs}` : ''}`;
}

/** Calls the API with the in-memory bearer token, refreshing once on 401, and validates the body. */
export async function api<T extends z.ZodType>(
  path: string,
  schema: T,
  options: RequestOptions = {},
): Promise<z.infer<T>> {
  const res = await send(path, options);
  if (res.status === 204) return schema.parse(undefined);
  return schema.parse(await res.json());
}

/** Same as `api` for calls that return no body (204) or whose body is not needed. */
export async function apiVoid(path: string, options: RequestOptions = {}): Promise<void> {
  await send(path, options);
}

async function send(path: string, options: RequestOptions): Promise<Response> {
  const key = options.idempotent ? crypto.randomUUID() : undefined;
  const attempt = async () =>
    fetch(urlOf(path, options.query), {
      method: options.method ?? 'GET',
      credentials: 'same-origin',
      ...(options.signal ? { signal: options.signal } : {}),
      headers: {
        ...BASE_HEADERS,
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
  let res: Response;
  try {
    res = await attempt();
    if (res.status === 401 && (await refreshSession()) !== null) res = await attempt();
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, 'UNREACHABLE', 'The HospitalOS server is not reachable.', null);
  }
  if (!res.ok) {
    const error = await errorOf(res);
    if (res.status === 401) publish(null);
    throw error;
  }
  return res;
}

/** Human message for any thrown value. */
export function messageOf(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.name === 'ZodError')
    return 'The server sent an unexpected answer. Reload the page; if it continues, tell the administrator.';
  return 'Something went wrong. Try again.';
}
