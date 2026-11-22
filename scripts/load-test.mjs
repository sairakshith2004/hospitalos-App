#!/usr/bin/env node
// Load test of the compiled server against hospitalos_test only (synthetic data). Starts the server
// on a spare loopback port, signs in with freshly rotated synthetic demo accounts, runs concurrent
// requests against the endpoints staff use most, and prints latency percentiles and error counts.
// Credentials are never printed. Usage: node scripts/load-test.mjs [concurrency] [requestsPerEndpoint]
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const env = parseEnv(readFileSync(join(root, '.env'), 'utf8'));
const PORT = 4280; // not 4190: that port is on the Fetch standard's blocked list
const BASE = `http://127.0.0.1:${PORT}`;
const CONCURRENCY = Number(process.argv[2] ?? 25);
const PER_ENDPOINT = Number(process.argv[3] ?? 200);

const seeded = execFileSync(process.execPath, ['dist/cli/seed-demo.js', 'test'], {
  cwd: join(root, 'apps', 'api'),
  env: {
    PATH: process.env.PATH,
    NODE_ENV: 'test',
    TEST_MIGRATION_DATABASE_URL: env.TEST_MIGRATION_DATABASE_URL,
  },
  encoding: 'utf8',
});
const accounts = {};
for (const line of seeded.split('\n')) {
  const m = /^\s+([A-Z]{2,3})\s+(demo-[a-z]+)\s+(\S+)\s*$/.exec(line);
  if (m) accounts[m[1]] = { username: m[2], password: m[3] };
}

const server = spawn(process.execPath, ['dist/server.js'], {
  cwd: join(root, 'apps', 'api'),
  env: {
    PATH: process.env.PATH,
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: String(PORT),
    LOG_LEVEL: 'error',
    RATE_LIMIT_MAX: '100000',
    DATABASE_URL: env.TEST_DATABASE_URL,
    DATABASE_ALLOWED_NAMES: 'hospitalos_test',
    RESET_CODE_PEPPER: env.RESET_CODE_PEPPER,
  },
  stdio: ['ignore', 'inherit', 'inherit'],
});
const stop = () => server.kill('SIGTERM');
process.on('exit', stop);

for (let i = 0; i < 60; i += 1) {
  try {
    if ((await fetch(`${BASE}/api/ready`)).ok) break;
  } catch {
    /* starting */
  }
  await new Promise((r) => setTimeout(r, 500));
}

async function token(role) {
  const res = await fetch(`${BASE}/api/v1/auth/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-App-Platform': 'web' },
    body: JSON.stringify({ ...accounts[role], deviceLabel: 'load test' }),
  });
  if (!res.ok) throw new Error(`sign-in failed for ${role}: ${res.status}`);
  return (await res.json()).accessToken;
}

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const rec = await token('REC');
const sa = await token('SA');
const pha = await token('PHA');
const scenarios = [
  ['dashboard (reception)', rec, '/api/v1/dashboard'],
  ['patient search', rec, '/api/v1/patients?q=Test'],
  ['queue', rec, '/api/v1/queue'],
  ['appointments (today)', rec, `/api/v1/appointments?date=${today}`],
  ['invoices', rec, '/api/v1/invoices'],
  ['prescription queue', pha, '/api/v1/prescriptions'],
  ['stock items', sa, '/api/v1/stock-items'],
  ['inbox counts', rec, '/api/v1/inbox/counts'],
  ['operations report (7 days)', sa, `/api/v1/reports/operations?from=${today}&to=${today}`],
];

function pct(sorted, p) {
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

const results = [];
for (const [name, tok, path] of scenarios) {
  const times = [];
  let errors = 0;
  let next = 0;
  const started = performance.now();
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < PER_ENDPOINT) {
        next += 1;
        const t = performance.now();
        try {
          const res = await fetch(`${BASE}${path}`, {
            headers: { Authorization: `Bearer ${tok}`, 'X-App-Platform': 'web' },
          });
          await res.arrayBuffer();
          if (!res.ok) errors += 1;
        } catch {
          errors += 1;
        }
        times.push(performance.now() - t);
      }
    }),
  );
  const elapsed = (performance.now() - started) / 1000;
  times.sort((a, b) => a - b);
  results.push({
    endpoint: name,
    requests: times.length,
    errors,
    'req/s': Math.round(times.length / elapsed),
    'p50 ms': Math.round(pct(times, 50)),
    'p95 ms': Math.round(pct(times, 95)),
    'max ms': Math.round(times[times.length - 1]),
  });
}
console.log(`Concurrency ${CONCURRENCY}, ${PER_ENDPOINT} requests per endpoint, hospitalos_test`);
console.table(results);
stop();
process.exit(results.some((r) => r.errors > 0) ? 1 : 0);
