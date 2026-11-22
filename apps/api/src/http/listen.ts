import { readFileSync } from 'node:fs';
import { createServer as createHttpServer, type RequestListener, type Server } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';

export type TlsFiles =
  | Readonly<{ certFile: string; keyFile: string }>
  | Readonly<{ pfxFile: string; passphraseFile: string }>;

function readSetting(path: string, setting: string): Buffer {
  try {
    return readFileSync(path);
  } catch {
    throw new Error(`${setting}: the file could not be read`);
  }
}

/**
 * The main listener: HTTPS when certificate files are configured, plain HTTP otherwise
 * (configuration refuses plain HTTP on a network address in production). TLS 1.2 is the floor.
 * Certificate errors stop start-up with a message that names the setting, never the file content.
 */
export function createListener(handler: RequestListener, tls?: TlsFiles): Server {
  if (tls === undefined) return createHttpServer(handler);
  if ('pfxFile' in tls) {
    const pfx = readSetting(tls.pfxFile, 'TLS_PFX_FILE');
    const passphrase = readSetting(tls.passphraseFile, 'TLS_PFX_PASSPHRASE_FILE')
      .toString('utf8')
      .trim();
    try {
      return createHttpsServer({ pfx, passphrase, minVersion: 'TLSv1.2' }, handler);
    } catch {
      throw new Error('TLS_PFX_FILE: not a valid PFX bundle, or the passphrase is wrong');
    }
  }
  const cert = readSetting(tls.certFile, 'TLS_CERT_FILE');
  const key = readSetting(tls.keyFile, 'TLS_KEY_FILE');
  try {
    return createHttpsServer({ cert, key, minVersion: 'TLSv1.2' }, handler);
  } catch {
    throw new Error('TLS_CERT_FILE / TLS_KEY_FILE: not a valid PEM certificate and key pair');
  }
}
