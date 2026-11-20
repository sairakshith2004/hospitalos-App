import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

/**
 * Seeds hospitalos_test with the synthetic catalogue and one demo account per role (fresh random
 * passwords every run) through the compiled operator command, and hands the credentials to the
 * tests in an owner-only temporary file. Credentials are never printed.
 */
export default function globalSetup(): void {
  const root = fileURLToPath(new URL('../../..', import.meta.url));
  const out = execFileSync(process.execPath, ['dist/cli/seed-demo.js', 'test'], {
    cwd: join(root, 'apps', 'api'),
    env: {
      PATH: process.env.PATH ?? '',
      NODE_ENV: 'test',
      TEST_MIGRATION_DATABASE_URL:
        parseEnv(readFileSync(join(root, '.env'), 'utf8')).TEST_MIGRATION_DATABASE_URL ?? '',
    },
    encoding: 'utf8',
  });
  const accounts: Record<string, { username: string; password: string }> = {};
  for (const line of out.split('\n')) {
    const m = /^\s+([A-Z]{2,3})\s+(demo-[a-z]+)\s+(\S+)\s*$/.exec(line);
    if (m?.[1] && m[2] && m[3]) accounts[m[1]] = { username: m[2], password: m[3] };
  }
  if (Object.keys(accounts).length !== 11)
    throw new Error('demo accounts were not created for every role');
  const file = join(mkdtempSync(join(tmpdir(), 'hos-e2e-')), 'accounts.json');
  writeFileSync(file, JSON.stringify(accounts), { mode: 0o600 });
  process.env.HOS_E2E_ACCOUNTS = file;
}
