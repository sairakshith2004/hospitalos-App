import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createListener } from '../src/http/listen';
import { createCertificates, psQuote, rotateLog, serverUrl } from '../src/ops/runtime';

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
