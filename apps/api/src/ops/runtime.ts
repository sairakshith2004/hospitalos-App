import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  statfsSync,
  writeFileSync,
} from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { join, resolve } from 'node:path';

import { runTool } from './backup';

/**
 * Install layout of a HospitalOS package (all under one folder, which may contain spaces):
 *
 *   <root>\runtime\node\node.exe        bundled Node.js 24
 *   <root>\runtime\pgsql\bin\*.exe      bundled PostgreSQL 17 (EDB Windows binaries)
 *   <root>\app\server\                  compiled API (server.js, ops\hosctl.js, db\migrations)
 *   <root>\app\web\                     built browser app
 *   <root>\config\hospitalos.env        settings with secrets (created once by setup)
 *   <root>\data\pgdata|backups|logs|run|certs
 *
 * HOS_HOME and HOS_PG_BIN override the root and the PostgreSQL bin folder (development and tests).
 */
export type Layout = Readonly<{
  root: string;
  server: string;
  web: string;
  config: string;
  envFile: string;
  data: string;
  pgdata: string;
  backups: string;
  logs: string;
  run: string;
  certs: string;
  pgBin: string;
  node: string;
}>;

export function layoutOf(root: string, env: NodeJS.ProcessEnv = process.env): Layout {
  const r = resolve(root);
  const data = join(r, 'data');
  return {
    root: r,
    server: join(r, 'app', 'server'),
    web: join(r, 'app', 'web'),
    config: join(r, 'config'),
    envFile: join(r, 'config', 'hospitalos.env'),
    data,
    pgdata: join(data, 'pgdata'),
    backups: join(data, 'backups'),
    logs: join(data, 'logs'),
    run: join(data, 'run'),
    certs: join(data, 'certs'),
    pgBin: env.HOS_PG_BIN ?? join(r, 'runtime', 'pgsql', 'bin'),
    node: process.execPath,
  };
}

export const isWindows = process.platform === 'win32';

// ------------------------------------------------------------------ PostgreSQL cluster

/** Creates the cluster (once). Superuser password via a temporary file, scram-sha-256 only. */
export async function initCluster(
  l: Layout,
  superuser: string,
  password: string,
  port: number,
): Promise<boolean> {
  if (existsSync(join(l.pgdata, 'PG_VERSION'))) return false;
  mkdirSync(l.run, { recursive: true });
  const pwfile = join(l.run, `initdb-${randomBytes(6).toString('hex')}`);
  writeFileSync(pwfile, `${password}\n`, { mode: 0o600 });
  try {
    const r = await runTool(l.pgBin, 'initdb', [
      `--pgdata=${l.pgdata}`,
      `--username=${superuser}`,
      `--pwfile=${pwfile}`,
      '--auth=scram-sha-256',
      '--encoding=UTF8',
      '--locale=C',
      '--data-checksums',
    ]);
    if (r.code !== 0) throw new Error(`initdb failed: ${r.stderr.split('\n')[0] ?? ''}`);
  } finally {
    rmSync(pwfile, { force: true });
  }
  // Loopback only: hospital PCs never reach PostgreSQL. Only HospitalOS connects to it.
  const conf = [
    '',
    '# HospitalOS settings (setup). PostgreSQL is reachable from this computer only.',
    "listen_addresses = '127.0.0.1'",
    `port = ${String(port)}`,
    "password_encryption = 'scram-sha-256'",
    'max_connections = 50',
    "log_destination = 'stderr'",
    "timezone = 'UTC'",
    '',
  ].join('\n');
  writeFileSync(
    join(l.pgdata, 'postgresql.conf'),
    readFileSync(join(l.pgdata, 'postgresql.conf'), 'utf8') + conf,
  );
  writeFileSync(
    join(l.pgdata, 'pg_hba.conf'),
    [
      '# HospitalOS: loopback TCP with scram-sha-256 only. No local trust, no network access.',
      'host    all    all    127.0.0.1/32    scram-sha-256',
      'host    all    all    ::1/128         scram-sha-256',
      '',
    ].join('\n'),
  );
  return true;
}

export async function clusterRunning(l: Layout): Promise<boolean> {
  if (!existsSync(join(l.pgdata, 'PG_VERSION'))) return false;
  const r = await runTool(l.pgBin, 'pg_ctl', ['status', `--pgdata=${l.pgdata}`]);
  return r.code === 0;
}

export async function startCluster(l: Layout): Promise<void> {
  if (await clusterRunning(l)) return;
  mkdirSync(l.logs, { recursive: true });
  const r = await runTool(l.pgBin, 'pg_ctl', [
    'start',
    `--pgdata=${l.pgdata}`,
    `--log=${join(l.logs, 'postgresql.log')}`,
    '--wait',
    '--timeout=90',
  ]);
  if (r.code !== 0)
    throw new Error(
      `PostgreSQL did not start: ${r.stderr.split('\n')[0] ?? r.stdout.split('\n')[0] ?? ''} (see data\\logs\\postgresql.log)`,
    );
}

export async function stopCluster(l: Layout): Promise<void> {
  if (!(await clusterRunning(l))) return;
  const r = await runTool(l.pgBin, 'pg_ctl', [
    'stop',
    `--pgdata=${l.pgdata}`,
    '--mode=fast',
    '--wait',
    '--timeout=90',
  ]);
  if (r.code !== 0)
    throw new Error(`PostgreSQL did not stop cleanly: ${r.stderr.split('\n')[0] ?? ''}`);
}

// ------------------------------------------------------------------ HospitalOS server process

export type ProbeResult = Readonly<{ status: number; body: string }> | null;

/** GET a local URL; null when nothing answers. HTTPS probes accept the local certificate. */
export function probe(url: string, timeoutMs = 3000): Promise<ProbeResult> {
  return new Promise((resolvePromise) => {
    const u = new URL(url);
    const req = (u.protocol === 'https:' ? httpsRequest : httpRequest)(
      {
        host: u.hostname,
        port: u.port,
        path: u.pathname,
        method: 'GET',
        timeout: timeoutMs,
        rejectUnauthorized: false,
      },
      (res) => {
        let body = '';
        res.on('data', (d: Buffer) => (body += d.toString('utf8')));
        res.on('end', () => {
          resolvePromise({ status: res.statusCode ?? 0, body });
        });
      },
    );
    req.on('timeout', () => {
      req.destroy();
      resolvePromise(null);
    });
    req.on('error', () => {
      resolvePromise(null);
    });
    req.end();
  });
}

export function serverUrl(env: Record<string, string>): string {
  const tls = (env.TLS_PFX_FILE ?? '') !== '' || (env.TLS_CERT_FILE ?? '') !== '';
  const host =
    env.HOST === '127.0.0.1' || env.HOST === '::1' ? 'localhost' : (env.HOST ?? 'localhost');
  return `${tls ? 'https' : 'http'}://${host}:${env.PORT ?? '8080'}`;
}

/** Is a HospitalOS server already running for this installation? (control token + live port) */
export async function serverRunning(env: Record<string, string>): Promise<boolean> {
  const health = await probe(`${serverUrl(env)}/api/health`, 2000);
  return health !== null && health.status === 200 && health.body.includes('"ok"');
}

/** Rotates hospitalos.log at start when it exceeds `maxBytes`, keeping `keep` old files. */
export function rotateLog(file: string, maxBytes = 20 * 1024 * 1024, keep = 10): boolean {
  if (!existsSync(file) || statSync(file).size < maxBytes) return false;
  for (let i = keep - 1; i >= 1; i -= 1) {
    const from = `${file}.${String(i)}`;
    if (existsSync(from)) renameSync(from, `${file}.${String(i + 1)}`);
  }
  renameSync(file, `${file}.1`);
  rmSync(`${file}.${String(keep + 1)}`, { force: true });
  return true;
}

/** Starts server.js detached (it keeps running after the console closes). Returns its PID. */
export function startServerProcess(l: Layout, env: Record<string, string>): number {
  mkdirSync(l.logs, { recursive: true });
  const out = openSync(join(l.logs, 'server-console.log'), 'a');
  const child = spawn(l.node, [join(l.server, 'server.js')], {
    cwd: l.server,
    env: { ...pickEnv(process.env), ...env },
    detached: true,
    stdio: ['ignore', out, out],
    windowsHide: true,
  });
  child.unref();
  if (child.pid === undefined)
    throw new Error('the HospitalOS server process could not be started');
  writeFileSync(join(l.run, 'server.pid'), `${String(child.pid)}\n`);
  return child.pid;
}

/** Only the OS variables a child needs; never the operator's unrelated environment secrets. */
function pickEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const keep = [
    'PATH',
    'Path',
    'SystemRoot',
    'SYSTEMROOT',
    'TEMP',
    'TMP',
    'HOME',
    'USERPROFILE',
    'LANG',
    'TZ',
    'COMPUTERNAME',
  ];
  const out: Record<string, string> = {};
  for (const k of keep) if (env[k] !== undefined) out[k] = env[k] ?? '';
  return out;
}

export async function waitFor(check: () => Promise<boolean>, seconds: number): Promise<boolean> {
  for (let i = 0; i < seconds * 2; i += 1) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

export function openBrowser(url: string): void {
  const [cmd, args] = isWindows
    ? ['cmd', ['/c', 'start', '""', url]]
    : process.platform === 'darwin'
      ? ['open', [url]]
      : ['xdg-open', [url]];
  spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

// ------------------------------------------------------------------ Windows administration

export type AdminStep = Readonly<{ ok: boolean; message: string }>;

/** Restricts a folder to Administrators, SYSTEM and the installing user (no inherited access). */
export function restrictFolder(path: string): AdminStep {
  if (!isWindows) {
    try {
      spawnSync('chmod', ['-R', 'go-rwx', path]);
      return { ok: true, message: `restricted ${path} to the owner` };
    } catch {
      return { ok: false, message: `could not restrict ${path}` };
    }
  }
  const user = process.env.USERNAME ?? '';
  const r = spawnSync(
    'icacls',
    [
      path,
      '/inheritance:r',
      '/grant:r',
      '*S-1-5-32-544:(OI)(CI)F',
      '/grant:r',
      '*S-1-5-18:(OI)(CI)F',
      ...(user ? ['/grant:r', `${user}:(OI)(CI)F`] : []),
    ],
    { windowsHide: true, encoding: 'utf8' },
  );
  return r.status === 0
    ? { ok: true, message: `restricted ${path} to Administrators, SYSTEM and ${user}` }
    : {
        ok: false,
        message: `icacls failed for ${path}: ${(r.stderr || r.stdout).trim().split('\n')[0] ?? ''}`,
      };
}

/** Inbound rule for the HTTPS port, hospital network only. Needs an administrator console. */
export function firewallRule(port: number): AdminStep {
  const name = `HospitalOS HTTPS ${String(port)}`;
  if (!isWindows) return { ok: false, message: 'firewall rules are configured on Windows only' };
  const exists = spawnSync('netsh', ['advfirewall', 'firewall', 'show', 'rule', `name=${name}`], {
    windowsHide: true,
  });
  if (exists.status === 0) return { ok: true, message: `firewall rule "${name}" already exists` };
  const r = spawnSync(
    'netsh',
    [
      'advfirewall',
      'firewall',
      'add',
      'rule',
      `name=${name}`,
      'dir=in',
      'action=allow',
      'protocol=TCP',
      `localport=${String(port)}`,
      'remoteip=localsubnet',
      'profile=domain,private',
    ],
    { windowsHide: true, encoding: 'utf8' },
  );
  return r.status === 0
    ? {
        ok: true,
        message: `firewall rule "${name}" added (local subnet, domain and private networks)`,
      }
    : {
        ok: false,
        message: `could not add the firewall rule (run setup from an administrator console): ${(r.stdout || r.stderr).trim().split('\n')[0] ?? ''}`,
      };
}

/**
 * Local hospital certificate authority + server certificate, using Windows' own PowerShell
 * (New-SelfSignedCertificate), so no OpenSSL is needed. Writes:
 *   data\certs\HospitalOS-Local-CA.cer   install on every client PC (Trusted Root CAs)
 *   data\certs\server.pfx (+ .pass)       used by the server
 * The CA's private key is removed from the Windows store afterwards. Elsewhere (development) it
 * uses openssl if present.
 */
/** A PowerShell single-quoted literal (a quote inside is doubled). */
export const psQuote = (value: string): string => `'${value.replace(/'/g, "''")}'`;

export function createCertificates(certs: string, names: readonly string[]): AdminStep {
  mkdirSync(certs, { recursive: true });
  const pfx = join(certs, 'server.pfx');
  if (existsSync(pfx))
    return { ok: true, message: 'a server certificate already exists; it was kept' };
  const pass = randomBytes(24).toString('base64url');
  const passFile = join(certs, 'server.pfx.pass');
  const dns = names.filter((n) => !/^\d+\.\d+\.\d+\.\d+$/.test(n));
  const ips = names.filter((n) => /^\d+\.\d+\.\d+\.\d+$/.test(n));
  if (isWindows) {
    const san = [...dns.map((d) => `DNS=${d}`), ...ips.map((i) => `IPAddress=${i}`)].join('&');
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "$ca = New-SelfSignedCertificate -Type Custom -Subject 'CN=HospitalOS Local CA' -KeyUsage CertSign,CRLSign,DigitalSignature -KeyExportPolicy NonExportable -KeyAlgorithm RSA -KeyLength 3072 -HashAlgorithm SHA256 -NotAfter (Get-Date).AddYears(10) -CertStoreLocation 'Cert:\\CurrentUser\\My' -TextExtension @('2.5.29.19={critical}{text}ca=1&pathlength=0')",
      `$srv = New-SelfSignedCertificate -Type Custom -Subject ${psQuote(`CN=${dns[0] ?? ips[0] ?? 'localhost'}`)} -Signer $ca -KeyExportPolicy Exportable -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 -NotAfter (Get-Date).AddYears(2) -CertStoreLocation 'Cert:\\CurrentUser\\My' -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.1',${psQuote(`2.5.29.17={text}${san}`)})`,
      `Export-Certificate -Cert $ca -FilePath ${psQuote(join(certs, 'HospitalOS-Local-CA.cer'))} | Out-Null`,
      '$pw = ConvertTo-SecureString -String $env:HOS_PFX_PASS -Force -AsPlainText',
      // AES-256/SHA-256: Node 24 (OpenSSL 3) rejects the legacy TripleDES-SHA1 default.
      `Export-PfxCertificate -Cert $srv -FilePath ${psQuote(pfx)} -Password $pw -CryptoAlgorithmOption AES256_SHA256 | Out-Null`,
      'Remove-Item -Path $srv.PSPath; Remove-Item -Path $ca.PSPath',
    ].join('; ');
    const r = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      {
        env: { ...process.env, HOS_PFX_PASS: pass },
        windowsHide: true,
        encoding: 'utf8',
      },
    );
    if (r.status !== 0)
      return {
        ok: false,
        message: `certificate creation failed: ${(r.stderr || r.stdout).trim().split('\n')[0] ?? ''}`,
      };
  } else {
    const key = join(certs, 'ca.key');
    const crt = join(certs, 'HospitalOS-Local-CA.cer');
    const skey = join(certs, 'server.key');
    const csr = join(certs, 'server.csr');
    const scrt = join(certs, 'server.crt');
    const ext = join(certs, 'server.ext');
    writeFileSync(
      ext,
      `basicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=${[...dns.map((d) => `DNS:${d}`), ...ips.map((i) => `IP:${i}`)].join(',')}\n`,
    );
    const steps: string[][] = [
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:3072',
        '-nodes',
        '-days',
        '3650',
        '-subj',
        '/CN=HospitalOS Local CA',
        '-addext',
        'basicConstraints=critical,CA:TRUE,pathlen:0',
        '-addext',
        'keyUsage=critical,keyCertSign,cRLSign',
        '-keyout',
        key,
        '-out',
        crt,
      ],
      [
        'req',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-subj',
        `/CN=${dns[0] ?? ips[0] ?? 'localhost'}`,
        '-keyout',
        skey,
        '-out',
        csr,
      ],
      [
        'x509',
        '-req',
        '-in',
        csr,
        '-CA',
        crt,
        '-CAkey',
        key,
        '-CAcreateserial',
        '-days',
        '730',
        '-extfile',
        ext,
        '-out',
        scrt,
      ],
      [
        'pkcs12',
        '-export',
        '-in',
        scrt,
        '-inkey',
        skey,
        '-certfile',
        crt,
        '-out',
        pfx,
        '-passout',
        'env:HOS_PFX_PASS',
        // Modern encryption: Node 24 (OpenSSL 3) rejects LibreSSL's legacy RC2/3DES default.
        '-certpbe',
        'AES-256-CBC',
        '-keypbe',
        'AES-256-CBC',
        '-macalg',
        'sha256',
      ],
    ];
    for (const args of steps) {
      const r = spawnSync('openssl', args, {
        env: { ...process.env, HOS_PFX_PASS: pass },
        encoding: 'utf8',
      });
      if (r.status !== 0)
        return {
          ok: false,
          message: `openssl failed: ${(r.stderr || '').trim().split('\n')[0] ?? ''}`,
        };
    }
    for (const f of [key, skey, csr, scrt, ext, join(certs, 'HospitalOS-Local-CA.srl')])
      rmSync(f, { force: true });
  }
  writeFileSync(passFile, `${pass}\n`, { mode: 0o600 });
  return {
    ok: true,
    message: `certificate created for ${names.join(', ')}; install data\\certs\\HospitalOS-Local-CA.cer on each client PC`,
  };
}

/** Daily backup through Windows Task Scheduler (runs backup.bat as the installing user). */
export function scheduleBackup(root: string, time: string): AdminStep {
  if (!/^\d{2}:\d{2}$/.test(time)) return { ok: false, message: 'time must be HH:MM (24-hour)' };
  if (!isWindows)
    return { ok: false, message: 'scheduled backups are configured with Windows Task Scheduler' };
  const r = spawnSync(
    'schtasks',
    [
      '/Create',
      '/F',
      '/SC',
      'DAILY',
      '/ST',
      time,
      '/TN',
      'HospitalOS\\Daily backup',
      '/TR',
      `"${join(root, 'backup.bat')}" --scheduled`,
    ],
    { windowsHide: true, encoding: 'utf8' },
  );
  return r.status === 0
    ? {
        ok: true,
        message: `daily backup scheduled at ${time} (Task Scheduler: HospitalOS\\Daily backup)`,
      }
    : {
        ok: false,
        message: `could not schedule the backup: ${(r.stderr || r.stdout).trim().split('\n')[0] ?? ''}`,
      };
}

export function ensureDirs(l: Layout): void {
  for (const d of [l.config, l.data, l.backups, l.logs, l.run, l.certs])
    mkdirSync(d, { recursive: true });
}

export function freeBytes(path: string): number | null {
  try {
    const s = statfsSync(path);
    return s.bavail * s.bsize;
  } catch {
    return null;
  }
}

export function countMigrations(serverDir: string): number {
  const dir = join(serverDir, 'db', 'migrations');
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.sql')).length : 0;
}

export function readPid(l: Layout): number | null {
  const f = join(l.run, 'server.pid');
  if (!existsSync(f)) return null;
  const n = Number(readFileSync(f, 'utf8').trim());
  return Number.isInteger(n) && n > 0 ? n : null;
}

// ------------------------------------------------------------------ trusted certificates

export type CertificateInfo = Readonly<{
  subject: string;
  issuer: string;
  validFrom: Date;
  validTo: Date;
  names: string[];
  selfIssued: boolean;
}>;

/**
 * Opens a PFX with its passphrase and reads the server certificate inside it, by serving it on a
 * temporary loopback port for one TLS handshake (Node cannot parse PFX into X509 directly).
 */
export async function inspectPfx(pfx: Buffer, passphrase: string): Promise<CertificateInfo> {
  const { createServer } = await import('node:https');
  const { connect } = await import('node:tls');
  let server: ReturnType<typeof createServer>;
  try {
    server = createServer({ pfx, passphrase, minVersion: 'TLSv1.2' }, (_req, res) => res.end());
  } catch {
    throw new Error(
      'the certificate file could not be opened: wrong passphrase, or not a PFX/PKCS#12 file',
    );
  }
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  try {
    return await new Promise<CertificateInfo>((resolveInfo, reject) => {
      const socket = connect(
        { host: '127.0.0.1', port, rejectUnauthorized: false, servername: 'localhost' },
        () => {
          const c = socket.getPeerCertificate();
          socket.end();
          const names = (c.subjectaltname ?? '')
            .split(',')
            .map((s) => s.trim().replace(/^(DNS|IP Address):/, ''))
            .filter(Boolean);
          resolveInfo({
            subject: firstOf(c.subject.CN),
            issuer: firstOf(c.issuer.CN),
            validFrom: new Date(c.valid_from),
            validTo: new Date(c.valid_to),
            names,
            selfIssued: JSON.stringify(c.subject) === JSON.stringify(c.issuer),
          });
        },
      );
      socket.on('error', reject);
    });
  } finally {
    server.close();
  }
}

const firstOf = (v: string | string[] | undefined): string =>
  Array.isArray(v) ? (v[0] ?? '') : (v ?? '');

/** Problems that make a certificate unusable for this server (empty = acceptable). */
export function certificateProblems(
  info: CertificateInfo,
  host: string,
  now = new Date(),
): string[] {
  const problems: string[] = [];
  if (info.validFrom > now)
    problems.push(`it is not valid until ${info.validFrom.toISOString().slice(0, 10)}`);
  if (info.validTo <= now)
    problems.push(`it expired on ${info.validTo.toISOString().slice(0, 10)}`);
  if (host !== '' && !info.names.includes(host))
    problems.push(
      `it does not name this server's address ${host} (it names: ${info.names.join(', ') || 'nothing'})`,
    );
  return problems;
}

/**
 * Installs a hospital-issued certificate as data\certs\server.pfx. The current one (if any) is kept
 * as a dated backup; nothing is deleted. The passphrase file is owner-only.
 */
export function installPfx(certs: string, pfx: Buffer, passphrase: string): string | null {
  mkdirSync(certs, { recursive: true });
  const target = join(certs, 'server.pfx');
  let kept: string | null = null;
  if (existsSync(target)) {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, 'Z');
    kept = join(certs, `server.pfx.${stamp}.bak`);
    renameSync(target, kept);
    const pass = join(certs, 'server.pfx.pass');
    if (existsSync(pass)) renameSync(pass, `${pass}.${stamp}.bak`);
  }
  writeFileSync(target, pfx, { mode: 0o600 });
  writeFileSync(join(certs, 'server.pfx.pass'), `${passphrase}\n`, { mode: 0o600 });
  return kept;
}

/** Why a listen_addresses value exposes PostgreSQL beyond this computer (null = loopback only). */
export function listenExposure(value: string): string | null {
  const parts = value
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const loopback = new Set(['localhost', '127.0.0.1', '::1']);
  const open = parts.filter((p) => !loopback.has(p));
  if (open.length === 0) return null;
  return open.includes('*') || open.includes('0.0.0.0') || open.includes('::')
    ? 'listens on every network address'
    : `also listens on ${open.join(', ')}`;
}
