import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

/**
 * The installation's settings file (config\hospitalos.env). It is created once by setup with
 * random secrets and never overwritten: an existing file is always kept as it is.
 */
export type EnvMap = Record<string, string>;

const LINE = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)\s*$/;

export function parseEnv(text: string): EnvMap {
  const env: EnvMap = {};
  for (const raw of text.split(/\r?\n/)) {
    if (raw.trim() === '' || raw.trimStart().startsWith('#')) continue;
    const match = LINE.exec(raw);
    if (!match?.[1]) continue;
    let value = match[2] ?? '';
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"'))
      value = value.slice(1, -1);
    env[match[1]] = value;
  }
  return env;
}

export function readEnvFile(path: string): EnvMap {
  return parseEnv(readFileSync(path, 'utf8'));
}

/** A random secret: URL-safe characters only, so it needs no escaping in URLs or files. */
export function secret(bytes = 48): string {
  return randomBytes(bytes).toString('base64url');
}

export type InstallMode = 'demo' | 'server';

export type NewConfigOptions = Readonly<{
  mode: InstallMode;
  /** Absolute install root; paths in the file are written in full. */
  root: string;
  host: string;
  port: number;
  pgPort: number;
  sep: '\\' | '/';
}>;

/** The settings for a new installation, with fresh random secrets. */
export function newConfig(o: NewConfigOptions): EnvMap {
  const j = (...parts: string[]) => [o.root, ...parts].join(o.sep);
  const database = o.mode === 'demo' ? 'hospitalos_demo' : 'hospitalos_prod';
  const ownerPw = secret();
  const appPw = secret();
  const pg = (user: string, pw: string) =>
    `postgres://${user}:${pw}@127.0.0.1:${String(o.pgPort)}/${database}`;
  const env: EnvMap = {
    HOSPITALOS_MODE: o.mode,
    NODE_ENV: o.mode === 'demo' ? 'development' : 'production',
    HOST: o.host,
    PORT: String(o.port),
    LOG_LEVEL: 'info',
    LOG_FILE: j('data', 'logs', 'hospitalos.log'),
    WEB_ROOT: j('app', 'web'),
    DATABASE_URL: pg('hos_app', appPw),
    DATABASE_ALLOWED_NAMES: database,
    MIGRATION_DATABASE_URL: pg('hos_owner', ownerPw),
    RESET_CODE_PEPPER: secret(),
    CONTROL_PORT: String(o.port + 1),
    CONTROL_TOKEN_FILE: j('data', 'run', 'control.token'),
    PG_PORT: String(o.pgPort),
    PG_SUPERUSER: 'hos_super',
    PG_SUPERUSER_PASSWORD: secret(),
    HOS_OWNER_PASSWORD: ownerPw,
    HOS_APP_PASSWORD: appPw,
    BACKUP_DIR: j('data', 'backups'),
    BACKUP_RETENTION: '14',
    // Production backups are encrypted by default (setup creates the key); demo backups are not.
    BACKUP_ENCRYPTION_KEY_FILE: o.mode === 'server' ? j('config', 'backup.key') : '',
    // Second destination (another drive or a NAS share): every backup is copied and re-verified there.
    BACKUP_COPY_DIR: '',
  };
  if (o.mode === 'server') {
    env.TLS_PFX_FILE = j('data', 'certs', 'server.pfx');
    env.TLS_PFX_PASSPHRASE_FILE = j('data', 'certs', 'server.pfx.pass');
  }
  return env;
}

const HEADER = [
  '# HospitalOS installation settings. Created by setup with random secrets.',
  '# Keep this file private (setup restricts it to administrators). Never email or share it.',
  '# Changing passwords here does not change them in PostgreSQL.',
  '',
];

export function serializeEnv(env: EnvMap): string {
  return [...HEADER, ...Object.entries(env).map(([k, v]) => `${k}=${v}`), ''].join('\n');
}

/**
 * Writes the file only if it does not exist yet ('wx' fails on an existing file, so a race cannot
 * overwrite either). Returns false when a file was already there and was left untouched.
 */
export function writeEnvFileOnce(path: string, env: EnvMap): boolean {
  if (existsSync(path)) return false;
  try {
    writeFileSync(path, serializeEnv(env), { flag: 'wx', mode: 0o600 });
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') return false;
    throw error;
  }
}
