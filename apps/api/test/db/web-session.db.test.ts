import { errorEnvelopeSchema, webSessionSchema } from '@hospitalos/contracts';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { one } from '../../src/db/sql';

import { createTestUser, startTestApi, testIp, type TestApi, type TestUser } from './api-support';

let api: TestApi;
let user: TestUser;

beforeAll(async () => {
  api = await startTestApi();
  user = await createTestUser(api.owner, { roles: ['REC'] });
});

afterAll(async () => {
  await api.close();
});

const HOST = 'hospital-server.test:8443';
const ORIGIN = `http://${HOST}`;
const codeOf = (body: unknown) => errorEnvelopeSchema.parse(body).error.code;

/** A request as the HospitalOS page itself makes it: same origin, CSRF header. */
function page(method: 'post' | 'get', path: string, ip = testIp()) {
  return request(api.app)
    [method](path)
    .set('Host', HOST)
    .set('Origin', ORIGIN)
    .set('X-HOS-CSRF', '1')
    .set('X-App-Platform', 'web')
    .set('X-Forwarded-For', ip);
}

function cookieOf(res: request.Response): string {
  const list = setCookies(res);
  const cookie = list.find((c) => c.startsWith('hos_rt='));
  if (cookie === undefined) throw new Error('no refresh cookie set');
  return cookie;
}
function setCookies(res: request.Response): string[] {
  const raw: unknown = res.headers['set-cookie'];
  return z
    .union([z.array(z.string()), z.string().transform((v) => [v])])
    .catch([])
    .parse(raw);
}
const valueOf = (cookie: string) => cookie.split(';')[0] ?? '';

async function webSignIn(ip = testIp()) {
  const res = await page('post', '/api/v1/auth/web/sessions', ip).send({
    username: user.username,
    password: user.password,
    deviceLabel: 'Reception PC 1',
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { res, cookie: cookieOf(res), body: webSessionSchema.parse(res.body) };
}

describe('browser session (HttpOnly refresh cookie, AD-M-029)', () => {
  it('signs in with the refresh token only in an HttpOnly, SameSite=Strict, path-scoped cookie', async () => {
    const { res, cookie, body } = await webSignIn();
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/api/v1/auth/web');
    // Plain HTTP (loopback demo only) → no Secure flag; HTTPS adds Secure and the __Secure- prefix.
    expect(cookie).not.toContain('Secure');
    expect(JSON.stringify(res.body)).not.toContain('hos_rt_');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(body.user.username).toBe(user.username);
    const me = await request(api.app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${body.accessToken}`);
    expect(me.status).toBe(200);
  });

  it('survives a page reload: refresh by cookie returns a new access token and rotates the cookie', async () => {
    const { cookie, body } = await webSignIn();
    const res = await page('post', '/api/v1/auth/web/refresh').set('Cookie', valueOf(cookie));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const next = webSessionSchema.parse(res.body);
    expect(next.accessToken).not.toBe(body.accessToken);
    expect(next.user.id).toBe(user.id);
    const rotated = cookieOf(res);
    expect(valueOf(rotated)).not.toBe(valueOf(cookie));
  });

  it('treats reuse of a spent refresh cookie as theft: 401 and the whole session ends', async () => {
    const { cookie, body } = await webSignIn();
    await page('post', '/api/v1/auth/web/refresh').set('Cookie', valueOf(cookie)).expect(200);
    const reuse = await page('post', '/api/v1/auth/web/refresh').set('Cookie', valueOf(cookie));
    expect(reuse.status).toBe(401);
    expect(cookieOf(reuse)).toContain('Max-Age=0');
    const me = await request(api.app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${body.accessToken}`);
    expect(me.status).toBe(401);
  });

  it('refuses cross-site requests: wrong Origin, missing Origin or missing CSRF header', async () => {
    const { cookie } = await webSignIn();
    const wrongOrigin = await request(api.app)
      .post('/api/v1/auth/web/refresh')
      .set('Host', HOST)
      .set('Origin', 'https://evil.example')
      .set('X-HOS-CSRF', '1')
      .set('Cookie', valueOf(cookie));
    expect(wrongOrigin.status).toBe(403);
    expect(codeOf(wrongOrigin.body)).toBe('CSRF_REJECTED');
    const noOrigin = await request(api.app)
      .post('/api/v1/auth/web/refresh')
      .set('Host', HOST)
      .set('X-HOS-CSRF', '1')
      .set('Cookie', valueOf(cookie));
    expect(noOrigin.status).toBe(403);
    const noHeader = await request(api.app)
      .post('/api/v1/auth/web/logout')
      .set('Host', HOST)
      .set('Origin', ORIGIN)
      .set('Cookie', valueOf(cookie));
    expect(noHeader.status).toBe(403);
    const signInCrossSite = await request(api.app)
      .post('/api/v1/auth/web/sessions')
      .set('Host', HOST)
      .set('Origin', 'https://evil.example')
      .set('X-HOS-CSRF', '1')
      .send({ username: user.username, password: user.password, deviceLabel: 'x' });
    expect(signInCrossSite.status).toBe(403);
    // The cookie still works from the page itself: the refused calls changed nothing.
    await page('post', '/api/v1/auth/web/refresh').set('Cookie', valueOf(cookie)).expect(200);
  });

  it('a cookie never authorizes data endpoints; only the bearer token does', async () => {
    const { cookie } = await webSignIn();
    const res = await request(api.app).get('/api/v1/auth/me').set('Cookie', valueOf(cookie));
    expect(res.status).toBe(401);
  });

  it('logout revokes the session, clears the cookie and is audited', async () => {
    const { cookie, body } = await webSignIn();
    const out = await page('post', '/api/v1/auth/web/logout').set('Cookie', valueOf(cookie));
    expect(out.status).toBe(204);
    expect(cookieOf(out)).toContain('Max-Age=0');
    await page('post', '/api/v1/auth/web/refresh').set('Cookie', valueOf(cookie)).expect(401);
    await request(api.app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${body.accessToken}`)
      .expect(401);
    const audit = await one(
      api.owner,
      sql`select count(*)::int as n from audit_logs where action = 'auth.logout' and actor_user_id = ${user.id}`,
      z.object({ n: z.number() }),
    );
    expect(audit.n).toBeGreaterThan(0);
    // Logout without a cookie is harmless.
    await page('post', '/api/v1/auth/web/logout').expect(204);
  });

  it('over HTTPS the cookie is Secure and __Secure- prefixed', async () => {
    const res = await request(api.app)
      .post('/api/v1/auth/web/sessions')
      .set('Host', HOST)
      .set('X-Forwarded-Proto', 'https')
      .set('Origin', `https://${HOST}`)
      .set('X-HOS-CSRF', '1')
      .set('X-Forwarded-For', testIp())
      .send({ username: user.username, password: user.password, deviceLabel: 'Ward PC' });
    expect(res.status).toBe(201);
    const cookie = setCookies(res).find((c) => c.startsWith('__Secure-hos_rt=')) ?? '';
    expect(cookie).toContain('; Secure');
    expect(cookie).toContain('HttpOnly');
    // An http:// Origin does not match an HTTPS page.
    const mixed = await request(api.app)
      .post('/api/v1/auth/web/refresh')
      .set('Host', HOST)
      .set('X-Forwarded-Proto', 'https')
      .set('Origin', ORIGIN)
      .set('X-HOS-CSRF', '1');
    expect(mixed.status).toBe(403);
  });

  it('a wrong password is refused with the same generic answer and no cookie', async () => {
    const res = await page('post', '/api/v1/auth/web/sessions').send({
      username: user.username,
      password: 'definitely-not-the-password',
      deviceLabel: 'x',
    });
    expect(res.status).toBe(401);
    expect(res.headers['set-cookie']).toBeUndefined();
  });
});
