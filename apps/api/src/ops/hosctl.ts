import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeSync } from 'node:fs';
import { hostname } from 'node:os';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

import pg from 'pg';

import { ask } from '../cli/prompt';

import {
  applyRetention,
  BackupError,
  createBackup,
  createKeyFile,
  listBackups,
  loadKey,
  partsOf,
  replaceWithBackup,
  verifyBackup,
  verifyRestore,
} from './backup';
import { newConfig, readEnvFile, writeEnvFileOnce, type EnvMap, type InstallMode } from './envfile';
import { provision } from './provision';
import {
  clusterRunning,
  countMigrations,
  certificateProblems,
  createCertificates,
  inspectPfx,
  listenExposure,
  installPfx,
  ensureDirs,
  firewallRule,
  freeBytes,
  initCluster,
  isWindows,
  layoutOf,
  openBrowser,
  probe,
  readPid,
  restrictFolder,
  rotateLog,
  scheduleBackup,
  serverRunning,
  serverUrl,
  startCluster,
  startServerProcess,
  stopCluster,
  waitFor,
  type Layout,
} from './runtime';
import { APP_VERSION as VERSION } from '../version';

/**
 * hosctl: the HospitalOS operations command behind setup.bat, run.bat, stop.bat, backup.bat,
 * restore.bat and health-check.bat. It never deletes hospital data: restores keep the previous
 * database and take a backup first; retention only removes old backup files it created.
 */

// Synchronous writes: process.exit() would otherwise drop output still queued for a pipe.
function say(line = ''): void {
  writeSync(1, `${line}\n`);
}
function fail(message: string, code = 1): never {
  writeSync(2, `\nERROR: ${message}\n`);
  process.exit(code);
}

function args(): { cmd: string; rest: string[]; flags: Map<string, string | true> } {
  const [cmd = 'help', ...rest] = process.argv.slice(2);
  const flags = new Map<string, string | true>();
  const positional: string[] = [];
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i] ?? '';
    if (a.startsWith('--')) {
      const next = rest[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags.set(a.slice(2), next);
        i += 1;
      } else flags.set(a.slice(2), true);
    } else positional.push(a);
  }
  return { cmd, rest: positional, flags };
}

/** Install root: HOS_HOME, else four levels up from app\server\ops\hosctl.js. */
function rootDir(): string {
  if (process.env.HOS_HOME) return process.env.HOS_HOME;
  return join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..');
}

function loadConfig(l: Layout): EnvMap {
  if (!existsSync(l.envFile)) fail('HospitalOS is not set up yet. Run setup.bat first.');
  return readEnvFile(l.envFile);
}

const managed = (env: EnvMap) => (env.PG_MANAGED ?? 'true') !== 'false';
const target = (env: EnvMap) => (env.HOSPITALOS_MODE === 'server' ? 'prod' : 'demo');

function superuserUrl(env: EnvMap): string {
  if (env.PG_SUPERUSER_URL) return env.PG_SUPERUSER_URL;
  const u = encodeURIComponent(env.PG_SUPERUSER ?? 'hos_super');
  const p = encodeURIComponent(env.PG_SUPERUSER_PASSWORD ?? '');
  return `postgres://${u}:${p}@127.0.0.1:${env.PG_PORT ?? '5433'}/postgres`;
}

/** Runs a bundled command (server\cli or server\db) with the installation's settings. */
function runNode(
  l: Layout,
  env: EnvMap,
  script: string,
  cliArgs: string[],
  interactive = false,
): number {
  const r = spawnSync(l.node, [join(l.server, script), ...cliArgs], {
    cwd: l.server,
    env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', ...env },
    stdio: interactive ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    windowsHide: true,
  });
  if (!interactive && r.status !== 0) {
    process.stderr.write(`${r.stderr || ''}${r.stdout || ''}`);
  }
  return r.status ?? 1;
}

function keyOf(env: EnvMap): Buffer | undefined {
  const file = env.BACKUP_ENCRYPTION_KEY_FILE ?? '';
  return file === '' ? undefined : loadKey(file);
}

async function pendingMigrations(env: EnvMap, shipped: number): Promise<number> {
  const client = new pg.Client({ connectionString: env.MIGRATION_DATABASE_URL });
  await client.connect();
  try {
    const exists = await client.query<{ ok: boolean }>(
      `select to_regclass('public.schema_migrations') is not null as ok`,
    );
    if (!exists.rows[0]?.ok) return shipped;
    const r = await client.query<{ n: number }>('select count(*)::int as n from schema_migrations');
    return Math.max(0, shipped - (r.rows[0]?.n ?? 0));
  } finally {
    await client.end();
  }
}

async function confirm(
  question: string,
  expected: string,
  flags: Map<string, string | true>,
): Promise<boolean> {
  if (flags.get('confirm') === expected) return true;
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question)).trim() === expected;
  } finally {
    rl.close();
  }
}

// ------------------------------------------------------------------ commands

/** Newest installed PostgreSQL bin folder on Windows (C:\Program Files\PostgreSQL\<version>\bin). */
function findInstalledPgBin(): string | null {
  if (!isWindows) return null;
  const base = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'PostgreSQL');
  if (!existsSync(base)) return null;
  const versions = readdirSync(base)
    .filter((v) => /^\d+(\.\d+)?$/.test(v))
    .sort((a, b) => Number(b) - Number(a));
  for (const v of versions) {
    const bin = join(base, v, 'bin');
    if (existsSync(join(bin, 'pg_dump.exe'))) return bin;
  }
  return null;
}

/** Fails with operator-friendly guidance when PostgreSQL does not answer. */
async function assertDatabaseReachable(url: string, managedCluster: boolean): Promise<void> {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    await client.query('select 1');
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
    const where = (() => {
      try {
        const u = new URL(url);
        return `${u.hostname}:${u.port || '5432'}`;
      } catch {
        return 'the configured address';
      }
    })();
    if (code === '28P01')
      fail(
        `PostgreSQL at ${where} refused the password. Check config\\hospitalos.env or re-run setup.`,
      );
    fail(
      managedCluster
        ? `the HospitalOS database at ${where} is not answering. See data\\logs\\postgresql.log.`
        : `cannot connect to PostgreSQL at ${where}. Is the PostgreSQL Windows service running? (Win+R → services.msc → "postgresql-x64-…" → Start)`,
    );
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** Validates and installs a hospital-issued PFX (asks for its passphrase). */
/** A new production database carries a placeholder hospital name: ask for the real one once. */
async function nameHospital(env: EnvMap, flags: Map<string, string | true>): Promise<void> {
  const client = new pg.Client({ connectionString: env.MIGRATION_DATABASE_URL });
  await client.connect();
  try {
    const current =
      (await client.query<{ name: string }>('select name from hospital_settings where id = 1'))
        .rows[0]?.name ?? '';
    if (current !== 'HospitalOS Outpatient Hospital') return;
    const given =
      typeof flags.get('hospital-name') === 'string'
        ? String(flags.get('hospital-name'))
        : process.stdin.isTTY
          ? (await ask('Official hospital name (shown on screens and receipts): ')).trim()
          : '';
    if (given.length < 2) {
      say(
        '  Hospital name not set yet: an administrator can set it under Administration → Hospital settings.',
      );
      return;
    }
    await client.query('begin');
    await client.query('update hospital_settings set name = $1 where id = 1', [
      given.slice(0, 160),
    ]);
    await client.query(
      `insert into audit_logs (actor_type, actor_label, action, entity_type, entity_id, changes) values ('system', 'operator:setup', 'settings.hospital_named', 'hospital_settings', '1', $1::jsonb)`,
      [JSON.stringify({ name: given.slice(0, 160) })],
    );
    await client.query('commit');
    say(`  Hospital name set: ${given}`);
  } finally {
    await client.end();
  }
}

async function importCertificate(l: Layout, file: string, host: string): Promise<void> {
  if (!existsSync(file)) fail(`certificate file not found: ${file}`);
  const pfx = readFileSync(file);
  const passphrase =
    process.env.HOS_PFX_PASSPHRASE ??
    (process.stdin.isTTY
      ? await ask('Passphrase of the certificate file (not shown): ', true)
      : '');
  let info;
  try {
    info = await inspectPfx(pfx, passphrase);
  } catch (error) {
    fail(error instanceof Error ? error.message : 'the certificate could not be read');
  }
  const problems = certificateProblems(info, host);
  if (problems.length > 0)
    fail(`this certificate cannot be used: ${problems.join('; ')}. Nothing was changed.`);
  say(
    `Certificate for ${info.names.join(', ')} issued by "${info.issuer}", valid until ${info.validTo.toISOString().slice(0, 10)}.`,
  );
  if (info.selfIssued)
    say('  Warning: it is self-signed; client computers must trust it explicitly.');
  const days = Math.floor((info.validTo.getTime() - Date.now()) / 86_400_000);
  if (days < 30) say(`  Warning: it expires in ${String(days)} days. Plan the renewal now.`);
  const kept = installPfx(l.certs, pfx, passphrase);
  say(
    `Installed as data\\certs\\server.pfx.${kept ? ` Previous certificate kept as ${kept}.` : ''}`,
  );
  say('Restart HospitalOS (stop.bat, then run.bat) to use it.');
}

async function setup(l: Layout, flags: Map<string, string | true>): Promise<void> {
  ensureDirs(l);
  let env: EnvMap;
  if (existsSync(l.envFile)) {
    env = readEnvFile(l.envFile);
    say(`Existing settings kept: ${l.envFile}`);
  } else {
    const mode: InstallMode = flags.get('mode') === 'server' ? 'server' : 'demo';
    const host =
      typeof flags.get('host') === 'string'
        ? String(flags.get('host'))
        : mode === 'demo'
          ? '127.0.0.1'
          : '';
    if (mode === 'server' && host === '')
      fail("server mode needs --host <this computer's LAN address>, e.g. --host 192.168.1.20");
    const port = Number(flags.get('port') ?? (mode === 'demo' ? 8080 : 8443));
    env = newConfig({
      mode,
      root: l.root,
      host,
      port,
      pgPort: Number(flags.get('pg-port') ?? 5433),
      sep: isWindows ? '\\' : '/',
    });
    if (flags.get('existing-postgres') !== undefined) {
      // An installed PostgreSQL service (the documented prerequisite). HospitalOS only adds its own
      // database and two roles; it never drops, recreates or changes other databases.
      let url = process.env.HOS_PG_SUPERUSER_URL ?? '';
      if (url === '') {
        if (!process.stdin.isTTY)
          fail(
            '--existing-postgres needs an interactive console (to type the PostgreSQL password)',
          );
        const pgPort = String(flags.get('pg-port') ?? '5432');
        const user =
          typeof flags.get('pg-user') === 'string' ? String(flags.get('pg-user')) : 'postgres';
        const password = await ask(
          `Password of the PostgreSQL user "${user}" (set when PostgreSQL was installed; not shown): `,
          true,
        );
        url = `postgres://${encodeURIComponent(user)}:${encodeURIComponent(password)}@127.0.0.1:${pgPort}/postgres`;
      }
      await assertDatabaseReachable(url, false);
      // A new installation must not share a PostgreSQL with another one: the HospitalOS roles would
      // already exist with other passwords, and staging credentials must never reach production.
      const probeClient = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5000 });
      await probeClient.connect();
      const taken = await probeClient
        .query<{ n: number }>(
          `select count(*)::int as n from pg_roles where rolname in ('hos_owner', 'hos_app')`,
        )
        .finally(() => probeClient.end());
      if ((taken.rows[0]?.n ?? 0) > 0)
        fail(
          'this PostgreSQL already holds another HospitalOS installation (its database roles exist). Nothing was changed. ' +
            'Staging and production must use separate PostgreSQL servers (separate computers). If you are reinstalling the same ' +
            'installation, restore its config\\hospitalos.env from your backup instead of running setup on a new folder.',
        );
      const pgBin =
        typeof flags.get('pg-bin') === 'string'
          ? String(flags.get('pg-bin'))
          : (findInstalledPgBin() ?? process.env.HOS_PG_BIN ?? '');
      if (pgBin !== '' && existsSync(pgBin)) {
        env.PG_BIN = pgBin;
      } else {
        say(
          '  Note: PostgreSQL tools (pg_dump, pg_restore) were not found; backup.bat will not work until',
        );
        say(
          '  PG_BIN in config\\hospitalos.env points at the PostgreSQL bin folder (or re-run with --pg-bin).',
        );
      }
      const p = partsOf(url);
      env.PG_MANAGED = 'false';
      env.PG_SUPERUSER_URL = url;
      env.PG_PORT = p.port;
      for (const k of ['DATABASE_URL', 'MIGRATION_DATABASE_URL'] as const) {
        const u = new URL(env[k] ?? '');
        u.port = p.port;
        env[k] = u.toString();
      }
    }
    writeEnvFileOnce(l.envFile, env);
    say(`Settings created: ${l.envFile} (mode: ${mode})`);
  }
  for (const dir of [l.config, l.data]) say(`  ${restrictFolder(dir).message}`);

  if (managed(env)) {
    if (!existsSync(l.pgBin))
      fail(
        `PostgreSQL binaries not found in ${l.pgBin}. See README-FIRST.txt (runtime prerequisites).`,
      );
    const created = await initCluster(
      l,
      env.PG_SUPERUSER ?? 'hos_super',
      env.PG_SUPERUSER_PASSWORD ?? '',
      Number(env.PG_PORT ?? 5433),
    );
    say(
      created
        ? 'PostgreSQL cluster created (loopback only).'
        : 'PostgreSQL cluster already exists; kept.',
    );
    await startCluster(l);
  }
  const database = env.DATABASE_ALLOWED_NAMES ?? '';
  const result = await provision({
    superuserUrl: superuserUrl(env),
    database,
    ownerPassword: env.HOS_OWNER_PASSWORD ?? '',
    appPassword: env.HOS_APP_PASSWORD ?? '',
  });
  say(`Database ${database}: ${result}.`);
  if (runNode(l, env, join('db', 'migrate-cli.js'), [target(env)]) !== 0) fail('migrations failed');
  say('Migrations applied.');
  if (runNode(l, env, join('cli', 'seed.js'), [target(env)]) !== 0)
    fail('reference data could not be loaded');
  say('Reference data loaded (roles, permissions, departments).');

  if (env.HOSPITALOS_MODE === 'server') {
    // Production backups are encrypted: create the key once (never replaced).
    const keyFile = env.BACKUP_ENCRYPTION_KEY_FILE ?? '';
    if (keyFile !== '' && !existsSync(keyFile)) {
      createKeyFile(keyFile);
      say(`  Backup encryption key created: ${keyFile}`);
      say(
        '  >>> Store a copy of this key OFF this computer now (without it, backups cannot be restored).',
      );
    }
    await nameHospital(env, flags);
    const names = [
      env.HOST ?? '',
      hostname(),
      ...(typeof flags.get('names') === 'string' ? String(flags.get('names')).split(',') : []),
    ].filter(Boolean);
    const tlsPfx = flags.get('tls-pfx');
    if (typeof tlsPfx === 'string') {
      // A certificate issued by the hospital's trusted CA (preferred for a live pilot).
      if (existsSync(join(l.certs, 'server.pfx')))
        say(
          '  A server certificate already exists; it was kept. Use import-certificate to replace it.',
        );
      else await importCertificate(l, tlsPfx, env.HOST ?? '');
    } else {
      say(`  ${createCertificates(l.certs, [...new Set(names)]).message}`);
    }
    if (flags.get('no-firewall') === undefined)
      say(`  ${firewallRule(Number(env.PORT ?? 8443)).message}`);
    say('');
    say('Create the first Super Administrator account (you choose the password):');
    if (runNode(l, env, join('cli', 'bootstrap-admin.js'), ['prod'], true) !== 0)
      say('  (skipped or failed; run setup.bat again to retry)');
  } else {
    say('');
    say('Demo accounts (synthetic data only):');
    runNode(l, { ...env, NODE_ENV: 'development' }, join('cli', 'seed-demo.js'), ['demo'], true);
  }
  say('');
  say(`Setup finished. Start HospitalOS with run.bat; it will open ${serverUrl(env)}`);
}

async function start(l: Layout, flags: Map<string, string | true>): Promise<void> {
  const env = loadConfig(l);
  const url = serverUrl(env);
  if (await serverRunning(env)) {
    say(`HospitalOS is already running at ${url}`);
    return;
  }
  if (managed(env)) {
    say('Starting PostgreSQL…');
    await startCluster(l);
  }
  say('Checking the database connection…');
  await assertDatabaseReachable(env.MIGRATION_DATABASE_URL ?? '', managed(env));
  const shipped = countMigrations(l.server);
  const pending = await pendingMigrations(env, shipped);
  if (pending > 0) {
    say(`${String(pending)} database update(s) to apply; taking a safety backup first…`);
    const b = await createBackup({
      binDir: l.pgBin,
      ownerUrl: env.MIGRATION_DATABASE_URL ?? '',
      backupDir: env.BACKUP_DIR ?? l.backups,
      runDir: l.run,
      key: keyOf(env),
      label: 'pre-migration',
    });
    say(`  backup: ${b.file}`);
    if (runNode(l, env, join('db', 'migrate-cli.js'), [target(env)]) !== 0)
      fail('database update failed; the safety backup above is intact');
  }
  if (env.LOG_FILE && rotateLog(env.LOG_FILE)) say('Log file rotated.');
  say('Starting the HospitalOS server…');
  startServerProcess(l, env);
  const ready = await waitFor(async () => (await probe(`${url}/api/ready`))?.status === 200, 60);
  if (!ready)
    fail(
      `the server did not become ready within 60 seconds. See ${env.LOG_FILE ?? 'data\\logs'} and data\\logs\\server-console.log`,
    );
  say(`HospitalOS is running: ${url}`);
  if (env.HOSPITALOS_MODE === 'server')
    say(`Other hospital computers: open ${url} in Edge or Chrome.`);
  if (flags.get('no-browser') === undefined) openBrowser(url);
}

async function stop(l: Layout): Promise<void> {
  const env = loadConfig(l);
  if (await serverRunning(env)) {
    const tokenFile = env.CONTROL_TOKEN_FILE ?? '';
    const token = existsSync(tokenFile) ? readFileSync(tokenFile, 'utf8').trim() : '';
    const status = await new Promise<number>((resolve) => {
      import('node:http')
        .then(({ request }) => {
          const req = request(
            {
              host: '127.0.0.1',
              port: Number(env.CONTROL_PORT),
              path: '/shutdown',
              method: 'POST',
              headers: { Authorization: `Bearer ${token}` },
              timeout: 5000,
            },
            (res) => {
              res.resume();
              resolve(res.statusCode ?? 0);
            },
          );
          req.on('error', () => {
            resolve(0);
          });
          req.end();
        })
        .catch(() => {
          resolve(0);
        });
    });
    if (status !== 202) say(`The server did not accept the stop request (HTTP ${String(status)}).`);
    const stopped = await waitFor(async () => !(await serverRunning(env)), 30);
    if (!stopped) {
      const pid = readPid(l);
      if (pid !== null) {
        say('The server did not stop in time; ending its process.');
        try {
          process.kill(pid);
        } catch {
          /* already gone */
        }
      }
    }
    say('HospitalOS server stopped.');
  } else say('HospitalOS server is not running.');
  if (managed(env)) {
    await stopCluster(l);
    say('PostgreSQL stopped (data kept).');
  }
}

type Check = Readonly<{ name: string; ok: boolean; detail: string; critical: boolean }>;

async function health(l: Layout): Promise<void> {
  const env = loadConfig(l);
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail: string, critical = true) =>
    checks.push({ name, ok, detail, critical });
  add('Settings file', true, l.envFile);
  if (managed(env)) add('PostgreSQL service', await clusterRunning(l), 'pg_ctl status');
  try {
    const c = new pg.Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 5000 });
    await c.connect();
    await c.query('select 1');
    // Client PCs must never reach PostgreSQL: only loopback addresses are acceptable.
    const listen =
      (await c.query<{ v: string }>(`select current_setting('listen_addresses') as v`)).rows[0]
        ?.v ?? '';
    await c.end();
    add('Database connection (hos_app)', true, env.DATABASE_ALLOWED_NAMES ?? '');
    const exposed = listenExposure(listen);
    add(
      'PostgreSQL not on the network',
      exposed === null,
      exposed === null
        ? `listen_addresses = '${listen}'`
        : `listen_addresses = '${listen}' (${exposed}); set it to 'localhost' and restart PostgreSQL`,
      env.HOSPITALOS_MODE === 'server',
    );
  } catch {
    add('Database connection (hos_app)', false, 'cannot connect as hos_app');
  }
  const url = serverUrl(env);
  const h = await probe(`${url}/api/health`);
  add('Application server', h?.status === 200, h ? `HTTP ${String(h.status)}` : 'not answering');
  const r = await probe(`${url}/api/ready`);
  add('API readiness', r?.status === 200, r ? `HTTP ${String(r.status)}` : 'not answering');
  const w = await probe(`${url}/`);
  add(
    'Browser app',
    w?.status === 200 && w.body.includes('id="root"'),
    w ? `HTTP ${String(w.status)}` : 'not answering',
  );
  const free = freeBytes(l.data);
  add(
    'Free disk space',
    free === null || free > 2 * 1024 ** 3,
    free === null ? 'unknown' : `${(free / 1024 ** 3).toFixed(1)} GB free`,
  );
  const latest = listBackups(env.BACKUP_DIR ?? l.backups)[0];
  if (latest) {
    const m = /_(\d{8})T(\d{6})Z/.exec(latest);
    const at = m
      ? Date.parse(
          `${m[1]?.slice(0, 4)}-${m[1]?.slice(4, 6)}-${m[1]?.slice(6, 8)}T${m[2]?.slice(0, 2)}:${m[2]?.slice(2, 4)}:${m[2]?.slice(4, 6)}Z`,
        )
      : 0;
    const hours = (Date.now() - at) / 3.6e6;
    add('Latest backup', hours < 26, `${latest} (${hours.toFixed(1)} h ago)`, false);
  } else add('Latest backup', false, 'no backup found', false);
  for (const c of checks)
    say(`${c.ok ? '[ OK ]' : c.critical ? '[FAIL]' : '[WARN]'} ${c.name.padEnd(30)} ${c.detail}`);
  const failed = checks.filter((c) => !c.ok && c.critical).length;
  say(failed === 0 ? '\nHospitalOS is healthy.' : `\n${String(failed)} critical check(s) failed.`);
  process.exitCode = failed === 0 ? 0 : 1;
}

async function backup(l: Layout, flags: Map<string, string | true>): Promise<void> {
  const env = loadConfig(l);
  if (managed(env) && !(await clusterRunning(l))) await startCluster(l);
  const key = keyOf(env);
  const dir = env.BACKUP_DIR ?? l.backups;
  const b = await createBackup({
    binDir: l.pgBin,
    ownerUrl: env.MIGRATION_DATABASE_URL ?? '',
    backupDir: dir,
    runDir: l.run,
    key,
    ...(flags.get('scheduled') ? { label: 'scheduled' } : {}),
  });
  say(
    `Backup written: ${b.file} (${(b.bytes / 1024 / 1024).toFixed(2)} MB, ${b.encrypted ? 'encrypted' : 'not encrypted'})`,
  );
  const v = await verifyBackup(l.pgBin, b.file, l.run, key);
  say(`Verified: checksum ok, ${String(v.tables)} tables readable.`);
  const copyDir = env.BACKUP_COPY_DIR ?? '';
  if (copyDir !== '') {
    // Second destination: copy the backup and its checksum, then verify the copy there.
    mkdirSync(copyDir, { recursive: true });
    const copy = join(copyDir, basename(b.file));
    copyFileSync(b.file, copy);
    copyFileSync(`${b.file}.sha256`, `${copy}.sha256`);
    await verifyBackup(l.pgBin, copy, l.run, key);
    say(`Copied and verified at the second destination: ${copy}`);
    const removedCopies = applyRetention(copyDir, Number(env.BACKUP_RETENTION ?? 14));
    if (removedCopies.length > 0)
      say(`Retention (second destination): removed ${String(removedCopies.length)} old backup(s).`);
  }
  const removed = applyRetention(dir, Number(env.BACKUP_RETENTION ?? 14));
  if (removed.length > 0) say(`Retention: removed ${String(removed.length)} old backup(s).`);
}

async function main(): Promise<void> {
  const { cmd, rest, flags } = args();
  const base = layoutOf(rootDir());
  // An installed PostgreSQL keeps its tools in its own bin folder (PG_BIN in the settings).
  const configuredBin = existsSync(base.envFile) ? readEnvFile(base.envFile).PG_BIN : undefined;
  const l =
    configuredBin && !process.env.HOS_PG_BIN
      ? layoutOf(rootDir(), { ...process.env, HOS_PG_BIN: configuredBin })
      : base;
  switch (cmd) {
    case 'setup':
      return setup(l, flags);
    case 'start':
      return start(l, flags);
    case 'stop':
      return stop(l);
    case 'health':
      return health(l);
    case 'backup':
      return backup(l, flags);
    case 'verify-backup': {
      const env = loadConfig(l);
      const file = rest[0] ?? fail('usage: verify-backup <file>');
      const v = await verifyBackup(l.pgBin, file, l.run, keyOf(env));
      say(
        `Backup OK: sha256 ${v.sha256}, ${String(v.tables)} tables, ${String(v.entries)} entries.`,
      );
      return;
    }
    case 'verify-restore': {
      const env = loadConfig(l);
      const file =
        rest[0] ??
        listBackups(env.BACKUP_DIR ?? l.backups).map((n) =>
          join(env.BACKUP_DIR ?? l.backups, n),
        )[0] ??
        fail('no backup found');
      const c = await verifyRestore({
        binDir: l.pgBin,
        superuserUrl: superuserUrl(env),
        ownerUrl: env.MIGRATION_DATABASE_URL ?? '',
        file,
        runDir: l.run,
        key: keyOf(env),
        expectedMigrations: countMigrations(l.server),
      });
      say(
        `Restore test passed for ${file}: ${String(c.migrations)} migrations, ${String(c.patients)} patients, ${String(c.users)} users, ${String(c.auditRows)} audit records. The test database was removed.`,
      );
      return;
    }
    case 'restore': {
      const env = loadConfig(l);
      const file = rest[0] ?? fail('usage: restore <backup file>');
      if (await serverRunning(env))
        fail('stop HospitalOS first (stop.bat). Nobody may be using it during a restore.');
      if (managed(env)) await startCluster(l);
      const database = env.DATABASE_ALLOWED_NAMES ?? '';
      say(`This replaces the live database ${database} with ${file}.`);
      say(
        'A safety backup of the current data is taken first, and the current database is kept under a new name.',
      );
      // Never across databases: staging backups hold synthetic data, production backups hold real
      // patients. The source is read from inside the backup, not from its file name.
      const source = (await verifyBackup(l.pgBin, file, l.run, keyOf(env))).database;
      if (source !== database)
        fail(
          `this backup was taken from ${source ?? 'an unknown database'}, not ${database}. Restoring across databases is refused (synthetic and real data must never mix).`,
        );
      if (!(await confirm(`Type the database name (${database}) to continue: `, database, flags)))
        fail('restore cancelled: confirmation did not match');
      const r = await replaceWithBackup({
        binDir: l.pgBin,
        superuserUrl: superuserUrl(env),
        ownerUrl: env.MIGRATION_DATABASE_URL ?? '',
        file,
        backupDir: env.BACKUP_DIR ?? l.backups,
        runDir: l.run,
        key: keyOf(env),
        expectedMigrations: countMigrations(l.server),
      });
      say(
        `Restore complete: ${String(r.check.patients)} patients, ${String(r.check.users)} users, ${String(r.check.auditRows)} audit records.`,
      );
      say(`Safety backup of the previous data: ${r.preRestoreBackup}`);
      say(`Previous database kept as: ${r.previousDatabase}`);
      return;
    }
    case 'backup-key': {
      const env = loadConfig(l);
      const file = env.BACKUP_ENCRYPTION_KEY_FILE || join(l.config, 'backup.key');
      createKeyFile(file);
      say(`Backup key created: ${file}`);
      say(
        'Set BACKUP_ENCRYPTION_KEY_FILE to this path in config\\hospitalos.env, and store a copy of the key OFF this computer.',
      );
      say('Without the key, encrypted backups cannot be restored.');
      return;
    }
    case 'migration-check': {
      // Validation only (read-only); see docs\\DATA-MIGRATION.md. Reports contain patient data.
      const env = loadConfig(l);
      const [csv, mapping] = rest;
      if (!csv || !mapping) fail('usage: migration-check <patients.csv> <mapping.json>');
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, 'Z');
      const out = join(l.data, 'migration', stamp);
      process.exitCode = runNode(
        l,
        env,
        join('cli', 'migration-check.js'),
        [csv, mapping, out],
        true,
      );
      return;
    }
    case 'import-certificate': {
      const env = loadConfig(l);
      if (env.HOSPITALOS_MODE !== 'server') fail('certificates are used in server mode only');
      await importCertificate(
        l,
        rest[0] ?? fail('usage: import-certificate <file.pfx>'),
        env.HOST ?? '',
      );
      return;
    }
    case 'reset-password': {
      // Administrator-assisted reset (AD-M-033): prompts for the username and the new password.
      const env = loadConfig(l);
      process.exitCode = runNode(l, env, join('cli', 'reset-password.js'), [target(env)], true);
      return;
    }
    case 'create-admin': {
      // First Super Administrator, only while none is active (the command refuses otherwise).
      const env = loadConfig(l);
      process.exitCode = runNode(l, env, join('cli', 'bootstrap-admin.js'), [target(env)], true);
      return;
    }
    case 'schedule-backup': {
      say(scheduleBackup(l.root, rest[0] ?? '02:00').message);
      return;
    }
    case 'version':
      say(`HospitalOS ${VERSION}`);
      return;
    default:
      say(
        'HospitalOS operations: setup | start | stop | health | backup | verify-backup <file> | verify-restore [file] | restore <file> | backup-key | schedule-backup [HH:MM] | migration-check <csv> <mapping> | import-certificate <pfx> | reset-password | create-admin | version',
      );
  }
}

main().catch((error: unknown) => {
  fail(
    error instanceof BackupError || error instanceof Error ? error.message : 'unexpected failure',
  );
});
