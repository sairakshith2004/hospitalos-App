import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createListener } from '../src/http/listen';
import {
  certificateProblems,
  createCertificates,
  inspectPfx,
  installPfx,
  listenExposure,
  psQuote,
  rotateLog,
  serverUrl,
} from '../src/ops/runtime';

const opensslAvailable = (() => {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

describe('ops runtime helpers', () => {
  it('quotes PowerShell literals so paths with apostrophes and spaces stay intact', () => {
    expect(psQuote("C:\\Users\\O'Brien\\Hospital OS")).toBe("'C:\\Users\\O''Brien\\Hospital OS'");
  });

  it('builds the browser URL from the settings (https only with a certificate)', () => {
    expect(serverUrl({ HOST: '127.0.0.1', PORT: '8080' })).toBe('http://localhost:8080');
    expect(serverUrl({ HOST: '192.168.1.20', PORT: '8443', TLS_PFX_FILE: 'x.pfx' })).toBe(
      'https://192.168.1.20:8443',
    );
  });

  it('rotates a log file only when it is over the size limit', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hos-log-'));
    const file = join(dir, 'hospitalos.log');
    writeFileSync(file, 'x'.repeat(100));
    expect(rotateLog(file, 1000)).toBe(false);
    expect(rotateLog(file, 10)).toBe(true);
    expect(existsSync(`${file}.1`)).toBe(true);
    expect(existsSync(file)).toBe(false);
  });

  it.runIf(opensslAvailable && process.platform !== 'win32')(
    'creates a local CA and a server PFX that the HTTPS listener accepts, and keeps it on re-run',
    () => {
      const certs = join(mkdtempSync(join(tmpdir(), 'hos certs ')), 'certs');
      const step = createCertificates(certs, ['192.168.1.20', 'hospital-server']);
      expect(step.ok, step.message).toBe(true);
      const pfxFile = join(certs, 'server.pfx');
      const passphraseFile = join(certs, 'server.pfx.pass');
      expect(statSync(passphraseFile).mode & 0o777).toBe(0o600);
      expect(readFileSync(join(certs, 'HospitalOS-Local-CA.cer'), 'utf8')).toContain(
        'BEGIN CERTIFICATE',
      );
      // No CA private key is left behind.
      expect(existsSync(join(certs, 'ca.key'))).toBe(false);
      expect(() => createListener(() => undefined, { pfxFile, passphraseFile })).not.toThrow();
      expect(createCertificates(certs, ['other']).message).toContain('kept');
    },
  );
});

describe('hospital-issued certificates (import-certificate)', () => {
  const run = (args: string[], cwd: string) =>
    execFileSync('openssl', args, { cwd, stdio: 'ignore' });
  /** A CA and a server certificate signed by it, exported as an AES-encrypted PFX. */
  function issue(dir: string, san: string, days: string): Buffer {
    writeFileSync(
      join(dir, 'ext.cnf'),
      `basicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\nsubjectAltName=${san}\n`,
    );
    run(
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '30',
        '-subj',
        '/CN=Synthetic Hospital CA',
        '-keyout',
        'ca.key',
        '-out',
        'ca.crt',
      ],
      dir,
    );
    run(
      [
        'req',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-subj',
        '/CN=hospital-server',
        '-keyout',
        's.key',
        '-out',
        's.csr',
      ],
      dir,
    );
    run(
      [
        'x509',
        '-req',
        '-in',
        's.csr',
        '-CA',
        'ca.crt',
        '-CAkey',
        'ca.key',
        '-CAcreateserial',
        '-days',
        days,
        '-extfile',
        'ext.cnf',
        '-out',
        's.crt',
      ],
      dir,
    );
    run(
      [
        'pkcs12',
        '-export',
        '-in',
        's.crt',
        '-inkey',
        's.key',
        '-certfile',
        'ca.crt',
        '-out',
        's.pfx',
        '-passout',
        'pass:example-passphrase',
        '-certpbe',
        'AES-256-CBC',
        '-keypbe',
        'AES-256-CBC',
        '-macalg',
        'sha256',
      ],
      dir,
    );
    return readFileSync(join(dir, 's.pfx'));
  }

  it.runIf(opensslAvailable)(
    'accepts a CA-issued certificate naming the server and installs it, keeping the old one',
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'hos-ca-'));
      const pfx = issue(dir, 'IP:192.168.1.20,DNS:hospital-server', '365');
      const info = await inspectPfx(pfx, 'example-passphrase');
      expect(info.issuer).toBe('Synthetic Hospital CA');
      expect(info.selfIssued).toBe(false);
      expect(info.names).toEqual(expect.arrayContaining(['192.168.1.20', 'hospital-server']));
      expect(certificateProblems(info, '192.168.1.20')).toEqual([]);
      const certs = join(dir, 'certs');
      expect(installPfx(certs, pfx, 'example-passphrase')).toBeNull();
      const kept = installPfx(certs, pfx, 'example-passphrase');
      expect(kept).toMatch(/server\.pfx\.\d{8}T\d{6}Z\.bak$/);
      expect(existsSync(kept ?? '')).toBe(true);
      // POSIX modes only; on Windows the certs folder is protected by setup's icacls ACL.
      if (process.platform !== 'win32')
        expect(statSync(join(certs, 'server.pfx.pass')).mode & 0o777).toBe(0o600);
      // The installed file works with the HTTPS listener.
      expect(() =>
        createListener(() => undefined, {
          pfxFile: join(certs, 'server.pfx'),
          passphraseFile: join(certs, 'server.pfx.pass'),
        }),
      ).not.toThrow();
    },
  );

  it.runIf(opensslAvailable)(
    'refuses a wrong passphrase, a certificate for another address, and an expired one',
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'hos-ca-'));
      const pfx = issue(dir, 'DNS:other-server', '365');
      await expect(inspectPfx(pfx, 'wrong')).rejects.toThrow('wrong passphrase');
      const info = await inspectPfx(pfx, 'example-passphrase');
      expect(certificateProblems(info, '192.168.1.20').join(' ')).toContain('does not name');
      const later = new Date(Date.now() + 400 * 86_400_000);
      expect(certificateProblems(info, 'other-server', later).join(' ')).toContain('expired');
    },
  );
});

describe('PostgreSQL network exposure check', () => {
  it('accepts loopback only and flags anything else', () => {
    expect(listenExposure('localhost')).toBeNull();
    expect(listenExposure('127.0.0.1, ::1')).toBeNull();
    expect(listenExposure('*')).toContain('every network address');
    expect(listenExposure('localhost,192.168.1.20')).toContain('192.168.1.20');
  });
});

describe('new installation settings', () => {
  it('server mode encrypts backups by default; demo mode does not; second destination starts empty', async () => {
    const { newConfig } = await import('../src/ops/envfile');
    const server = newConfig({
      mode: 'server',
      root: 'C:\\Hospital OS',
      host: '192.168.1.20',
      port: 8443,
      pgPort: 5432,
      sep: '\\',
    });
    const demo = newConfig({
      mode: 'demo',
      root: 'C:\\Hospital OS',
      host: '127.0.0.1',
      port: 8080,
      pgPort: 5432,
      sep: '\\',
    });
    expect(server.BACKUP_ENCRYPTION_KEY_FILE).toBe('C:\\Hospital OS\\config\\backup.key');
    expect(demo.BACKUP_ENCRYPTION_KEY_FILE).toBe('');
    expect(server.BACKUP_COPY_DIR).toBe('');
    expect(server.DATABASE_ALLOWED_NAMES).toBe('hospitalos_prod');
    expect(demo.DATABASE_ALLOWED_NAMES).toBe('hospitalos_demo');
    expect(server.NODE_ENV).toBe('production');
  });
});
