import { spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';

import pg from 'pg';

/**
 * Backups use pg_dump's custom format (consistent snapshot, compressed, restorable table by table).
 * Credentials reach pg_dump/pg_restore only through a temporary password file readable by the
 * current user, never on the command line. Every backup gets a SHA-256 sidecar; with an encryption
 * key configured the dump is stored only in encrypted form (AES-256-GCM).
 */

export class BackupError extends Error {
  override name = 'BackupError';
}

export type ToolResult = Readonly<{ code: number; stdout: string; stderr: string }>;

const EXE = process.platform === 'win32' ? '.exe' : '';

export function runTool(
  binDir: string,
  tool: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv = {},
): Promise<ToolResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(join(binDir, tool + EXE), args, {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let done = false;
    const finish = (code: number | null) => {
      if (done) return;
      done = true;
      resolve({ code: code ?? 1, stdout, stderr });
    };
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString('utf8')));
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
    child.on('error', (error) => {
      done = true;
      reject(new BackupError(`${tool} could not be started (${error.message})`));
    });
    // Finish when the tool exits. Waiting for 'close' alone hangs on Windows: `pg_ctl start`
    // launches postgres.exe, which inherits the output pipes and keeps them open for as long as the
    // server runs (found by the first Windows CI run). Output gets up to 2 s to drain.
    child.on('exit', (code) => {
      const timer = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        finish(code);
      }, 2000);
      child.once('close', () => {
        clearTimeout(timer);
        finish(code);
      });
    });
  });
}

/** user, password, host, port and database of a postgres:// URL. */
export function partsOf(url: string): {
  user: string;
  password: string;
  host: string;
  port: string;
  database: string;
} {
  const u = new URL(url);
  return {
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    host: u.hostname,
    port: u.port || '5432',
    database: decodeURIComponent(u.pathname.replace(/^\//, '')),
  };
}

/** The connection URL without its password (safe on a command line). */
export function withoutPassword(url: string): string {
  const u = new URL(url);
  u.password = '';
  return u.toString();
}

export function withDatabase(url: string, database: string): string {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
}

/** Runs `work` with a temporary pgpass file (removed afterwards, even on failure). */
async function withPassFile<T>(
  runDir: string,
  url: string,
  work: (env: NodeJS.ProcessEnv) => Promise<T>,
): Promise<T> {
  mkdirSync(runDir, { recursive: true });
  const p = partsOf(url);
  const file = join(runDir, `pgpass-${randomBytes(6).toString('hex')}`);
  const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/:/g, '\\:');
  writeFileSync(file, `${esc(p.host)}:${p.port}:*:${esc(p.user)}:${esc(p.password)}\n`, {
    mode: 0o600,
  });
  try {
    return await work({ PGPASSFILE: file, PGCONNECT_TIMEOUT: '10' });
  } finally {
    rmSync(file, { force: true });
  }
}

export async function sha256Of(file: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

// ------------------------------------------------------------------ encryption

const MAGIC = Buffer.from('HOSBK1\n', 'utf8'); // 7 bytes
const IV_BYTES = 12;
const TAG_BYTES = 16;

export function loadKey(file: string): Buffer {
  const key = Buffer.from(readFileSync(file, 'utf8').trim(), 'base64');
  if (key.length !== 32)
    throw new BackupError('BACKUP_ENCRYPTION_KEY_FILE must hold 32 bytes (base64)');
  return key;
}

/** Writes a new random key file; refuses to replace an existing one (old backups need it). */
export function createKeyFile(file: string): void {
  if (existsSync(file))
    throw new BackupError('a backup key file already exists; it was not replaced');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${randomBytes(32).toString('base64')}\n`, { flag: 'wx', mode: 0o600 });
}

export async function encryptFile(src: string, dest: string, key: Buffer): Promise<void> {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const out = createWriteStream(dest, { mode: 0o600 });
  out.write(Buffer.concat([MAGIC, iv]));
  await pipeline(createReadStream(src), cipher, out, { end: false });
  await new Promise<void>((resolve, reject) => {
    out.end(cipher.getAuthTag(), () => {
      resolve();
    });
    out.on('error', reject);
  });
}

export async function decryptFile(src: string, dest: string, key: Buffer): Promise<void> {
  const size = statSync(src).size;
  if (size < MAGIC.length + IV_BYTES + TAG_BYTES)
    throw new BackupError('encrypted backup is truncated');
  const fd = openSync(src, 'r');
  const head = Buffer.alloc(MAGIC.length + IV_BYTES);
  const tag = Buffer.alloc(TAG_BYTES);
  try {
    readSync(fd, head, 0, head.length, 0);
    readSync(fd, tag, 0, TAG_BYTES, size - TAG_BYTES);
  } finally {
    closeSync(fd);
  }
  if (!head.subarray(0, MAGIC.length).equals(MAGIC))
    throw new BackupError('not a HospitalOS encrypted backup');
  const decipher = createDecipheriv('aes-256-gcm', key, head.subarray(MAGIC.length));
  decipher.setAuthTag(tag);
  try {
    await pipeline(
      createReadStream(src, { start: head.length, end: size - TAG_BYTES - 1 }),
      decipher,
      createWriteStream(dest, { mode: 0o600 }),
    );
  } catch {
    rmSync(dest, { force: true });
    throw new BackupError('backup could not be decrypted: wrong key or the file was altered');
  }
}

// ------------------------------------------------------------------ backup files

const NAME = /^hospitalos_[a-z_]+_\d{8}T\d{6}Z(?:_[a-z-]+)?\.dump(?:\.enc)?$/;

export function backupFileName(database: string, at: Date, label?: string): string {
  const stamp = at
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z');
  return `${database}_${stamp}${label ? `_${label}` : ''}.dump`;
}

export function isBackupFile(name: string): boolean {
  return NAME.test(name);
}

/** Backup files in `dir`, newest first (by the timestamp in the name). */
export function listBackups(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter(isBackupFile)
    .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
}

/**
 * Retention: keeps the newest `keep` scheduled/manual backups; pre-restore safety copies are never
 * removed automatically. keep = 0 keeps everything. Only files that match the backup name pattern
 * (and their .sha256 sidecars) are ever deleted.
 */
export function applyRetention(dir: string, keep: number): string[] {
  if (keep <= 0) return [];
  const removable = listBackups(dir).filter((n) => !n.includes('_pre-restore'));
  const removed = removable.slice(keep);
  for (const name of removed) {
    rmSync(join(dir, name), { force: true });
    rmSync(join(dir, `${name}.sha256`), { force: true });
  }
  return removed;
}

export type BackupOptions = Readonly<{
  binDir: string;
  ownerUrl: string;
  backupDir: string;
  runDir: string;
  key?: Buffer | undefined;
  label?: string;
  now?: Date;
}>;

export type BackupResult = Readonly<{
  file: string;
  bytes: number;
  sha256: string;
  encrypted: boolean;
}>;

export async function createBackup(o: BackupOptions): Promise<BackupResult> {
  mkdirSync(o.backupDir, { recursive: true });
  const database = partsOf(o.ownerUrl).database;
  const name = backupFileName(database, o.now ?? new Date(), o.label);
  const plain = join(o.backupDir, `${name}.partial`);
  const result = await withPassFile(o.runDir, o.ownerUrl, (env) =>
    runTool(
      o.binDir,
      'pg_dump',
      [
        '--format=custom',
        '--compress=6',
        `--file=${plain}`,
        `--dbname=${withoutPassword(o.ownerUrl)}`,
      ],
      env,
    ),
  );
  if (result.code !== 0) {
    rmSync(plain, { force: true });
    throw new BackupError(`pg_dump failed: ${result.stderr.split('\n')[0] ?? 'unknown error'}`);
  }
  let final = join(o.backupDir, name);
  if (o.key) {
    final += '.enc';
    await encryptFile(plain, final, o.key);
    rmSync(plain, { force: true });
  } else {
    renameSync(plain, final);
  }
  const sha256 = await sha256Of(final);
  writeFileSync(`${final}.sha256`, `${sha256}  ${basename(final)}\n`, { mode: 0o600 });
  return { file: final, bytes: statSync(final).size, sha256, encrypted: o.key !== undefined };
}

export type VerifyResult = Readonly<{
  sha256: string;
  tables: number;
  entries: number;
  database: string | null;
}>;

/** Decrypts (if needed) into the run folder and returns the path of a plain dump to read. */
async function plainDump(
  file: string,
  runDir: string,
  key?: Buffer,
): Promise<{ path: string; cleanup: () => void }> {
  if (!file.endsWith('.enc')) return { path: file, cleanup: () => undefined };
  if (!key)
    throw new BackupError('this backup is encrypted; BACKUP_ENCRYPTION_KEY_FILE is not configured');
  mkdirSync(runDir, { recursive: true });
  const path = join(runDir, `restore-${randomBytes(6).toString('hex')}.dump`);
  await decryptFile(file, path, key);
  return {
    path,
    cleanup: () => {
      rmSync(path, { force: true });
    },
  };
}

/**
 * Integrity check without touching any database: the SHA-256 sidecar matches, the file decrypts
 * (when encrypted), and pg_restore can read its table of contents, which lists the core tables.
 */
export async function verifyBackup(
  binDir: string,
  file: string,
  runDir: string,
  key?: Buffer,
): Promise<VerifyResult> {
  if (!isBackupFile(basename(file))) throw new BackupError('not a HospitalOS backup file name');
  const sidecar = `${file}.sha256`;
  if (!existsSync(sidecar)) throw new BackupError('the .sha256 file for this backup is missing');
  const expected = readFileSync(sidecar, 'utf8').trim().split(/\s+/)[0] ?? '';
  const actual = await sha256Of(file);
  if (expected !== actual)
    throw new BackupError('checksum mismatch: the backup file was altered or is incomplete');
  const dump = await plainDump(file, runDir, key);
  try {
    const list = await runTool(binDir, 'pg_restore', ['--list', dump.path]);
    if (list.code !== 0)
      throw new BackupError(
        `pg_restore cannot read the backup: ${list.stderr.split('\n')[0] ?? ''}`,
      );
    const lines = list.stdout.split('\n').filter((l) => /^\d+;/.test(l));
    const tables = lines.filter((l) => / TABLE public /.test(l));
    for (const required of ['patients', 'users', 'audit_logs', 'schema_migrations']) {
      if (!tables.some((l) => l.includes(` TABLE public ${required} `))) {
        throw new BackupError(`the backup does not contain the ${required} table`);
      }
    }
    // The source database is recorded in the archive header (";     dbname: hospitalos_prod").
    const database = /^;\s+dbname:\s+(\S+)/im.exec(list.stdout)?.[1] ?? null;
    return { sha256: actual, tables: tables.length, entries: lines.length, database };
  } finally {
    dump.cleanup();
  }
}

// ------------------------------------------------------------------ restore

export type RestoreCheck = Readonly<{
  migrations: number;
  patients: number;
  users: number;
  auditRows: number;
}>;

async function inspect(url: string): Promise<RestoreCheck> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query<RestoreCheck>(
      `select (select count(*)::int from schema_migrations) as migrations,
              (select count(*)::int from patients) as patients,
              (select count(*)::int from users) as users,
              (select count(*)::int from audit_logs) as "auditRows"`,
    );
    if (!rows[0]) throw new BackupError('restored database could not be inspected');
    return rows[0];
  } finally {
    await client.end();
  }
}

async function superQuery(superuserUrl: string, text: string): Promise<void> {
  const client = new pg.Client({ connectionString: superuserUrl });
  await client.connect();
  try {
    await client.query(text);
  } finally {
    await client.end();
  }
}

const SAFE_DB = /^hospitalos_[a-z0-9_]+$/;

/** Restores a backup into a NEW database `target` (which must not exist), as hos_owner. */
export async function restoreInto(
  o: Readonly<{
    binDir: string;
    superuserUrl: string;
    ownerUrl: string;
    file: string;
    target: string;
    runDir: string;
    key?: Buffer | undefined;
  }>,
): Promise<RestoreCheck> {
  if (!SAFE_DB.test(o.target)) throw new BackupError('invalid restore target name');
  await superQuery(
    o.superuserUrl,
    `create database ${o.target} owner hos_owner encoding 'UTF8' template template0`,
  );
  await superQuery(o.superuserUrl, `revoke all on database ${o.target} from public`);
  await superQuery(o.superuserUrl, `grant connect on database ${o.target} to hos_app`);
  const targetOwnerUrl = withDatabase(o.ownerUrl, o.target);
  const dump = await plainDump(o.file, o.runDir, o.key);
  try {
    const result = await withPassFile(o.runDir, targetOwnerUrl, (env) =>
      runTool(
        o.binDir,
        'pg_restore',
        ['--exit-on-error', '--no-owner', `--dbname=${withoutPassword(targetOwnerUrl)}`, dump.path],
        env,
      ),
    );
    if (result.code !== 0) {
      throw new BackupError(
        `pg_restore failed: ${result.stderr.split('\n').find((l) => l.trim() !== '') ?? 'unknown error'}`,
      );
    }
  } finally {
    dump.cleanup();
  }
  return inspect(targetOwnerUrl);
}

/** Proves a backup restores: into an isolated hospitalos_restorecheck_* database, inspected, dropped. */
export async function verifyRestore(
  o: Readonly<{
    binDir: string;
    superuserUrl: string;
    ownerUrl: string;
    file: string;
    runDir: string;
    key?: Buffer | undefined;
    expectedMigrations: number;
  }>,
): Promise<RestoreCheck> {
  const target = `hospitalos_restorecheck_${Date.now().toString(36)}`;
  try {
    const check = await restoreInto({ ...o, target });
    if (check.migrations !== o.expectedMigrations) {
      throw new BackupError(
        `restored database has ${String(check.migrations)} migrations, expected ${String(o.expectedMigrations)}`,
      );
    }
    return check;
  } finally {
    await superQuery(o.superuserUrl, `drop database if exists ${target} with (force)`).catch(
      () => undefined,
    );
  }
}

/**
 * Replaces the live database with a backup, keeping every previous copy:
 * 1. the backup is verified;  2. a pre-restore backup of the live database is taken;
 * 3. the backup is restored into a new database and inspected;
 * 4. the live database is renamed to <name>_pre_restore_<time> (kept, not dropped) and the restored
 *    one takes its name. The server must be stopped (no connections).
 */
export async function replaceWithBackup(
  o: Readonly<{
    binDir: string;
    superuserUrl: string;
    ownerUrl: string;
    file: string;
    backupDir: string;
    runDir: string;
    key?: Buffer | undefined;
    expectedMigrations: number;
  }>,
): Promise<{ check: RestoreCheck; preRestoreBackup: string; previousDatabase: string }> {
  await verifyBackup(o.binDir, o.file, o.runDir, o.key);
  const live = partsOf(o.ownerUrl).database;
  if (!SAFE_DB.test(live)) throw new BackupError('invalid live database name');
  const safety = await createBackup({
    binDir: o.binDir,
    ownerUrl: o.ownerUrl,
    backupDir: o.backupDir,
    runDir: o.runDir,
    key: o.key,
    label: 'pre-restore',
  });
  const stamp = Date.now().toString(36);
  const staging = `${live}_restoring_${stamp}`;
  const previous = `${live}_pre_restore_${stamp}`;
  let check: RestoreCheck;
  try {
    check = await restoreInto({ ...o, target: staging });
    if (check.migrations !== o.expectedMigrations) {
      throw new BackupError(
        `backup has ${String(check.migrations)} migrations, this version expects ${String(o.expectedMigrations)}`,
      );
    }
  } catch (error) {
    await superQuery(o.superuserUrl, `drop database if exists ${staging} with (force)`).catch(
      () => undefined,
    );
    throw error;
  }
  await superQuery(o.superuserUrl, `alter database ${live} rename to ${previous}`);
  try {
    await superQuery(o.superuserUrl, `alter database ${staging} rename to ${live}`);
  } catch (error) {
    await superQuery(o.superuserUrl, `alter database ${previous} rename to ${live}`);
    throw error;
  }
  return { check, preRestoreBackup: safety.file, previousDatabase: previous };
}
