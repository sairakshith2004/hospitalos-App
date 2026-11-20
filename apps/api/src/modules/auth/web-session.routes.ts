import { signInRequestSchema, webSessionSchema } from '@hospitalos/contracts';
import { Router, type Request, type Response } from 'express';

import { AppError } from '../../lib/errors';
import { metaOf } from '../../http/context';

import type { AuthService } from './auth.service';

/**
 * Browser sessions for apps/web (AD-M-029). The refresh token never reaches JavaScript: it lives
 * in an HttpOnly, SameSite=Strict cookie scoped to /api/v1/auth/web, Secure (and `__Secure-`
 * prefixed) whenever the listener is HTTPS. The short-lived access token is returned in the body
 * and kept in memory by the page; every data request still uses it as a bearer token, so cookies
 * alone never authorize anything except these three endpoints.
 *
 * CSRF: the cookie endpoints also require (1) an Origin header equal to this server's own origin
 * and (2) the custom `X-HOS-CSRF: 1` header, which a cross-site page cannot send without a CORS
 * preflight that this API never grants for these routes.
 */

export const WEB_COOKIE_PATH = '/api/v1/auth/web';
const SECURE_NAME = '__Secure-hos_rt';
const PLAIN_NAME = 'hos_rt';
const REFRESH_SHAPE = /^hos_rt_[A-Za-z0-9_-]{43}$/;

const unauthenticated = () => new AppError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
const forbiddenOrigin = () =>
  new AppError(403, 'CSRF_REJECTED', 'This request must come from the HospitalOS page itself.');

function cookieName(req: Request): string {
  return req.secure ? SECURE_NAME : PLAIN_NAME;
}

/** Reads one cookie by name without a parser dependency. Never logged. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (header === undefined) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return undefined;
}

function setRefreshCookie(req: Request, res: Response, token: string, maxAgeSeconds: number) {
  const attributes = [
    `${cookieName(req)}=${token}`,
    `Path=${WEB_COOKIE_PATH}`,
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${String(Math.max(0, Math.floor(maxAgeSeconds)))}`,
  ];
  if (req.secure) attributes.push('Secure');
  res.append('Set-Cookie', attributes.join('; '));
}

function clearRefreshCookie(req: Request, res: Response) {
  setRefreshCookie(req, res, '', 0);
}

/** Origin must be exactly this server's origin, and the custom header must be present. */
export function assertSameOrigin(req: Request): void {
  const origin = req.get('origin');
  const host = req.get('host');
  if (origin === undefined || host === undefined || req.get('x-hos-csrf') !== '1') {
    throw forbiddenOrigin();
  }
  if (origin !== `${req.protocol}://${host}`) throw forbiddenOrigin();
}

function refreshTokenOf(req: Request): string | undefined {
  const value = readCookie(req.headers.cookie, cookieName(req));
  return value !== undefined && REFRESH_SHAPE.test(value) ? value : undefined;
}

/** Refresh cookie lifetime: the session's absolute limit is enforced by the server anyway. */
const COOKIE_MAX_AGE_SECONDS = 24 * 60 * 60;

export function webSessionRouter(auth: AuthService): Router {
  const router = Router();

  router.post('/auth/web/sessions', async (req, res) => {
    assertSameOrigin(req);
    const body = signInRequestSchema.parse(req.body);
    const result = await auth.signIn(
      body.username,
      body.password,
      { deviceLabel: body.deviceLabel, platform: 'web', appVersion: null },
      metaOf(req),
    );
    setRefreshCookie(req, res, result.refreshToken, COOKIE_MAX_AGE_SECONDS);
    res
      .status(201)
      .set('Cache-Control', 'no-store')
      .json(
        webSessionSchema.parse({
          accessToken: result.accessToken,
          accessExpiresAt: result.accessExpiresAt,
          user: result.user,
        }),
      );
  });

  /** Page load or access-token expiry: rotates the cookie and returns a fresh access token. */
  router.post('/auth/web/refresh', async (req, res) => {
    assertSameOrigin(req);
    const token = refreshTokenOf(req);
    if (token === undefined) {
      clearRefreshCookie(req, res);
      throw unauthenticated();
    }
    let rotated: Awaited<ReturnType<AuthService['refresh']>>;
    try {
      rotated = await auth.refresh(token, metaOf(req));
    } catch (error) {
      clearRefreshCookie(req, res);
      throw error;
    }
    setRefreshCookie(req, res, rotated.refreshToken, COOKIE_MAX_AGE_SECONDS);
    res.set('Cache-Control', 'no-store').json(
      webSessionSchema.parse({
        accessToken: rotated.accessToken,
        accessExpiresAt: rotated.accessExpiresAt,
        user: await auth.me(rotated.userId),
      }),
    );
  });

  /** Ends the browser's session (by its cookie) and clears the cookie. Always 204. */
  router.post('/auth/web/logout', async (req, res) => {
    assertSameOrigin(req);
    const token = refreshTokenOf(req);
    if (token !== undefined) await auth.signOutByRefreshToken(token, metaOf(req));
    clearRefreshCookie(req, res);
    res.status(204).end();
  });

  return router;
}
