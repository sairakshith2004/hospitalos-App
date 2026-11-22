#!/usr/bin/env node
// Builds the HospitalOS Windows ZIP and verifies it.
//
//   node scripts/package-windows.mjs [--with-node] [--pg-zip <file> --pg-sha256 <hex>] [--no-build]
//
// --with-node   downloads the official Node.js Windows x64 ZIP for the version running this script
//               (nodejs.org), verifies it against nodejs.org's SHASUMS256.txt, and bundles node.exe
//               with its LICENSE.
// --pg-zip      bundles PostgreSQL binaries from an EDB "windows-x64-binaries" ZIP you downloaded;
//               --pg-sha256 is required (EDB publishes no checksum file, so you must supply one you
//               obtained through a channel you trust). Only bin, lib and share are copied.
//
// The package never contains .env files, keys, certificates, database files, node_modules or
// anything outside the HospitalOS build. The finished ZIP is scanned for those and extracted into a
// clean folder to prove it is complete.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const run = (cmd, cmdArgs, opts = {}) =>
  execFileSync(cmd, cmdArgs, { cwd: root, encoding: 'utf8', ...opts });
const say = (line) => process.stdout.write(`${line}\n`);
const fail = (message) => {
  process.stderr.write(`\nPACKAGE FAILED: ${message}\n`);
  process.exit(1);
};

async function sha256File(path) {
  const hash = createHash('sha256');
  await new Promise((resolve, reject) => {
    createReadStream(path)
      .on('data', (d) => hash.update(d))
      .on('end', resolve)
      .on('error', reject);
  });
  return hash.digest('hex');
}

// ------------------------------------------------------------------ version and build
const version = /APP_VERSION = '([^']+)'/.exec(
  readFileSync(join(root, 'apps/api/src/version.ts'), 'utf8'),
)?.[1];
if (!version) fail('cannot read APP_VERSION');
const commit = run('git', ['rev-parse', '--short', 'HEAD']).trim();
const dirty = run('git', ['status', '--porcelain']).trim() !== '';
if (!flag('--no-build')) {
  say('Building web app and server…');
  run('npm', ['run', 'build'], { stdio: 'inherit' });
}
for (const f of [
  'apps/api/dist/server.js',
  'apps/api/dist/ops/hosctl.js',
  'apps/web/dist/index.html',
]) {
  if (!existsSync(join(root, f))) fail(`${f} is missing; run npm run build`);
}

// --name/--out: e.g. --out dist --name HospitalOS-Windows-Demo (the client demonstration ZIP).
const name = value('--name') ?? `HospitalOS-${version}-win-x64`;
if (!/^[A-Za-z0-9._-]+$/.test(name))
  fail('--name may contain letters, digits, dot, dash and underscore only');
const releaseDir = join(root, value('--out') ?? 'release');
const stage = join(releaseDir, name);
rmSync(stage, { recursive: true, force: true }); // only our own staging folder
mkdirSync(stage, { recursive: true });

// ------------------------------------------------------------------ application files
// Server source maps are build-time aids (never served; Node ignores them without --enable-source-maps).
cpSync(join(root, 'apps/api/dist'), join(stage, 'app/server'), {
  recursive: true,
  filter: (src) => !src.endsWith('.map'),
});
cpSync(join(root, 'apps/web/dist'), join(stage, 'app/web'), { recursive: true });
const toCrlf = (text) => text.replace(/\r?\n/g, '\r\n');
for (const f of readdirSync(join(root, 'packaging/windows'))) {
  const src = join(root, 'packaging/windows', f);
  if (statSync(src).isDirectory()) continue;
  if (f.endsWith('.bat') || f.endsWith('.txt'))
    writeFileSync(join(stage, f), toCrlf(readFileSync(src, 'utf8')));
  else if (f.endsWith('.md')) cpSync(src, join(stage, f));
}
mkdirSync(join(stage, 'docs'), { recursive: true });
for (const f of readdirSync(join(root, 'packaging/windows/docs')))
  cpSync(join(root, 'packaging/windows/docs', f), join(stage, 'docs', f));
cpSync(join(root, 'docs/ROLE-PERMISSION-REPORT.md'), join(stage, 'ROLE-PERMISSION-REPORT.md'));
writeFileSync(
  join(stage, 'docs', 'hospitalos.env.example'),
  toCrlf(readFileSync(join(root, 'packaging/windows/hospitalos.env.example'), 'utf8')),
);

// ------------------------------------------------------------------ runtimes
mkdirSync(join(stage, 'runtime/node'), { recursive: true });
mkdirSync(join(stage, 'runtime/pgsql'), { recursive: true });
const runtimeNotes = [
  'runtime\\node   Node.js 24 for Windows x64: node.exe (+ LICENSE).',
  'runtime\\pgsql  PostgreSQL 17 Windows x64 binaries: bin\\, lib\\, share\\ (see README-FIRST.txt).',
  '',
];
const nodeVersion = process.version;
if (flag('--with-node')) {
  const work = mkdtempSync(join(tmpdir(), 'hos-node-'));
  const zipName = `node-${nodeVersion}-win-x64.zip`;
  const base = `https://nodejs.org/dist/${nodeVersion}`;
  say(`Downloading ${zipName} from nodejs.org…`);
  const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text();
  const expected = sums
    .split('\n')
    .find((l) => l.endsWith(`  ${zipName}`))
    ?.split(/\s+/)[0];
  if (!expected) fail(`${zipName} is not listed in SHASUMS256.txt`);
  const zipBytes = Buffer.from(await (await fetch(`${base}/${zipName}`)).arrayBuffer());
  const actual = createHash('sha256').update(zipBytes).digest('hex');
  if (actual !== expected) fail(`Node.js ZIP checksum mismatch (${actual} ≠ ${expected})`);
  writeFileSync(join(work, zipName), zipBytes);
  const inner = `node-${nodeVersion}-win-x64`;
  writeFileSync(
    join(stage, 'runtime/node/node.exe'),
    run('unzip', ['-p', join(work, zipName), `${inner}/node.exe`], {
      encoding: 'buffer',
      maxBuffer: 256 * 1024 * 1024,
    }),
  );
  writeFileSync(
    join(stage, 'runtime/node/LICENSE'),
    run('unzip', ['-p', join(work, zipName), `${inner}/LICENSE`]),
  );
  rmSync(work, { recursive: true, force: true });
  runtimeNotes.push(
    `Bundled: Node.js ${nodeVersion} (${zipName}, sha256 ${expected}, verified against nodejs.org SHASUMS256.txt).`,
  );
  say(`  Node.js ${nodeVersion} verified (sha256 ${expected.slice(0, 16)}…)`);
} else {
  runtimeNotes.push(
    'Node.js is NOT bundled in this build: copy node.exe from the official Node.js 24 Windows x64 ZIP into runtime\\node\\.',
  );
}
const pgZip = value('--pg-zip');
if (pgZip) {
  const want = value('--pg-sha256');
  if (!want || !/^[0-9a-f]{64}$/i.test(want))
    fail('--pg-zip needs --pg-sha256 <64 hex characters>');
  const got = await sha256File(pgZip);
  if (got.toLowerCase() !== want.toLowerCase()) fail(`PostgreSQL ZIP checksum mismatch (${got})`);
  const work = mkdtempSync(join(tmpdir(), 'hos-pg-'));
  run('unzip', ['-q', pgZip, 'pgsql/bin/*', 'pgsql/lib/*', 'pgsql/share/*', '-d', work]);
  cpSync(join(work, 'pgsql'), join(stage, 'runtime/pgsql'), { recursive: true });
  rmSync(work, { recursive: true, force: true });
  runtimeNotes.push(
    `Bundled: PostgreSQL binaries from ${relative(root, pgZip)} (sha256 ${got}, checksum supplied by the packager).`,
  );
} else {
  runtimeNotes.push(
    'PostgreSQL is NOT bundled in this build: extract the PostgreSQL 17 Windows x64 binaries ZIP so that runtime\\pgsql\\bin\\pg_ctl.exe exists.',
  );
}
writeFileSync(join(stage, 'runtime/README.txt'), toCrlf(runtimeNotes.join('\n') + '\n'));

// ------------------------------------------------------------------ notices, version, source
const licenses = new Map();
for (const ws of ['@hospitalos/api', '@hospitalos/web', '@hospitalos/contracts']) {
  const tree = JSON.parse(
    run('npm', ['ls', '--omit=dev', '--all', '--json', '-w', ws], { maxBuffer: 64 * 1024 * 1024 }),
  );
  const walk = (deps) => {
    for (const [pkg, info] of Object.entries(deps ?? {})) {
      if (pkg.startsWith('@hospitalos/')) {
        walk(info.dependencies);
        continue;
      }
      const manifest = join(root, 'node_modules', pkg, 'package.json');
      const license = existsSync(manifest)
        ? (JSON.parse(readFileSync(manifest, 'utf8')).license ?? 'see package')
        : 'see package';
      licenses.set(
        `${pkg}@${info.version}`,
        typeof license === 'string' ? license : JSON.stringify(license),
      );
      walk(info.dependencies);
    }
  };
  walk(tree.dependencies);
}
const notices = [
  'HospitalOS third-party notices',
  '',
  'The compiled server and browser app include these open-source packages (production dependencies).',
  "Full license texts are available from each package's source repository.",
  '',
  ...[...licenses.entries()].sort().map(([pkg, lic]) => `${pkg}  —  ${lic}`),
  '',
  'Runtimes (when bundled): Node.js — MIT (runtime\\node\\LICENSE); PostgreSQL — PostgreSQL License.',
  '',
];
writeFileSync(join(stage, 'THIRD-PARTY-NOTICES.txt'), toCrlf(notices.join('\n')));
const migrations = readdirSync(join(stage, 'app/server/db/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort();
writeFileSync(
  join(stage, 'VERSION.txt'),
  toCrlf(
    [
      `HospitalOS ${version}`,
      `Build: git ${commit}${dirty ? ' (working tree had uncommitted changes)' : ''}, ${new Date().toISOString()}`,
      `Built with Node.js ${nodeVersion}`,
      'Status: development candidate. Not validated for clinical use. Windows execution not yet verified by the developers.',
      `Database migrations (${String(migrations.length)}): ${migrations.join(', ')}`,
      `server.js sha256: ${await sha256File(join(stage, 'app/server/server.js'))}`,
      '',
    ].join('\n'),
  ),
);
mkdirSync(join(stage, 'source'), { recursive: true });
run('git', [
  'archive',
  '--format=zip',
  '-o',
  join(stage, 'source/hospitalos-source.zip'),
  'HEAD',
  '--',
  'apps/api',
  'apps/web',
  'packages',
  'scripts',
  'packaging',
  'docs',
  '.github',
  'package.json',
  'package-lock.json',
  'tsconfig.base.json',
  'eslint.base.mjs',
  '.nvmrc',
  '.prettierrc',
  '.prettierignore',
  '.gitignore',
  '.env.example',
  'README.md',
]);

// ------------------------------------------------------------------ zip
const zipPath = join(releaseDir, `${name}.zip`);
rmSync(zipPath, { force: true });
run('zip', ['-r', '-X', '-q', zipPath, name], { cwd: releaseDir });
const zipSha = await sha256File(zipPath);
writeFileSync(`${zipPath}.sha256`, `${zipSha}  ${name}.zip\n`);

// ------------------------------------------------------------------ verification
say('Verifying the ZIP…');
const listing = run('unzip', ['-Z1', zipPath]).split('\n').filter(Boolean);
const forbidden = [
  [/(^|\/)\.env$/, '.env file'],
  [/(^|\/)\.env\.(?!example$)/, '.env variant'],
  [/\.(pem|key|pfx|p12|crt|cer)$/i, 'key or certificate'],
  [/(^|\/)pgdata\//, 'database files'],
  [/(^|\/)node_modules\//, 'node_modules'],
  [/(^|\/)\.git\//, '.git'],
  [/(^|\/)data\//, 'installation data'],
  [/(^|\/)config\/hospitalos\.env$/, 'installation settings'],
  [/\.map$/, 'source map'],
  [/(^|\/)apps\/mobile\//, 'mobile app'],
];
const problems = [];
for (const entry of listing)
  for (const [re, what] of forbidden) if (re.test(entry)) problems.push(`${what}: ${entry}`);
// The source archive is checked too (tracked files only, but be explicit).
const sourceListing = run('unzip', ['-Z1', join(stage, 'source/hospitalos-source.zip')])
  .split('\n')
  .filter(Boolean);
for (const entry of sourceListing)
  if (/(^|\/)\.env$/.test(entry) || /\.(pem|key|pfx)$/i.test(entry))
    problems.push(`source archive: ${entry}`);
if (problems.length > 0) fail(`forbidden content:\n  ${problems.join('\n  ')}`);

const required = [
  'README-WINDOWS.md',
  'USER-GUIDE.md',
  'DEMO-LOGINS.md',
  'TEST-REPORT.md',
  'run.bat',
  'stop.bat',
  'backup.bat',
  'restore.bat',
  'health-check.bat',
  'setup.bat',
  'README-FIRST.txt',
  'VERSION.txt',
  'THIRD-PARTY-NOTICES.txt',
  'runtime/README.txt',
  'docs/OPERATOR-GUIDE.md',
  'docs/MULTI-COMPUTER-SETUP.md',
  'docs/BACKUP-AND-RESTORE.md',
  'docs/TROUBLESHOOTING.md',
  'docs/GO-NO-GO.md',
  'docs/CERTIFICATE-REQUIREMENTS.md',
  'docs/MASTER-DATA-SETUP.md',
  'ROLE-PERMISSION-REPORT.md',
  'docs/INCIDENT-RESPONSE.md',
  'docs/DATA-MIGRATION.md',
  'docs/CLINICAL-ACCEPTANCE-TESTING.md',
  'docs/ROLLBACK-AND-FALLBACK.md',
  'docs/DEDICATED-SERVER.md',
  'app/server/cli/migration-check.js',
  'docs/hospitalos.env.example',
  'app/server/server.js',
  'app/server/ops/hosctl.js',
  'app/server/cli/seed.js',
  'app/server/db/migrate-cli.js',
  'app/web/index.html',
  'source/hospitalos-source.zip',
  ...migrations.map((m) => `app/server/db/migrations/${m}`),
].map((p) => `${name}/${p}`);
const missing = required.filter((p) => !listing.includes(p));
if (missing.length > 0) fail(`missing from the ZIP:\n  ${missing.join('\n  ')}`);

const clean = mkdtempSync(join(tmpdir(), 'hos zip check '));
run('unzip', ['-q', zipPath, '-d', clean]);
const extracted = join(clean, name);
const out = run(process.execPath, [join(extracted, 'app/server/ops/hosctl.js'), 'version'], {
  env: { PATH: process.env.PATH, HOS_HOME: extracted },
}).trim();
if (out !== `HospitalOS ${version}`) fail(`extracted hosctl answered "${out}"`);
const notSetUp = (() => {
  try {
    run(process.execPath, [join(extracted, 'app/server/ops/hosctl.js'), 'health'], {
      env: { PATH: process.env.PATH, HOS_HOME: extracted },
      stdio: 'pipe',
    });
    return 'unexpectedly healthy';
  } catch (error) {
    return String(error.stderr ?? '');
  }
})();
if (!notSetUp.includes('not set up yet'))
  fail('extracted package did not report "not set up yet" before setup');
const bat = readFileSync(join(extracted, 'run.bat'), 'utf8');
if (!bat.includes('\r\n')) fail('run.bat does not have Windows (CRLF) line endings');
rmSync(clean, { recursive: true, force: true });

const sizeMb = (statSync(zipPath).size / 1024 / 1024).toFixed(1);
say('');
say(`ZIP:      ${relative(root, zipPath)} (${sizeMb} MB, ${String(listing.length)} entries)`);
say(`SHA-256:  ${zipSha}`);
say(`Version:  ${version} (git ${commit}${dirty ? ', uncommitted changes present' : ''})`);
say(
  `Runtimes: Node.js ${flag('--with-node') ? `${nodeVersion} bundled` : 'not bundled'}; PostgreSQL ${pgZip ? 'bundled' : 'not bundled'}`,
);
say(
  'Checks:   no secrets/keys/data/node_modules/source maps; all required files present; extracted',
);
say(
  '          into a clean folder with a space in its path; hosctl runs and reports "not set up yet";',
);
say('          .bat files have CRLF line endings.');
