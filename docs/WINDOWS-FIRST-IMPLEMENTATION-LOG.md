# HospitalOS Windows-first implementation log

Running record of phases W1 to W7 (master instruction of 2026-11-20). Each phase lists what was
built, changed files, database changes, tests actually run with their real results, known problems,
security findings and next tasks. Architecture: [WINDOWS-ARCHITECTURE.md](WINDOWS-ARCHITECTURE.md).
Open problems: [KNOWN-ISSUES.md](KNOWN-ISSUES.md).

**Environment for every result below unless stated otherwise:** macOS (Darwin 27.2), Node 24.20.0,
npm 11.19, PostgreSQL 17.11 in the project's own Docker container (`hospitalos-mobile-db`,
127.0.0.1:5433). **No Windows machine has run any of this.** Windows results are reported only
from a real Windows run.

## Starting state (2026-11-20)

- Git root: `hospitalos-App/` (the outer `hospitalos-App-main/` folder is not a repository, KI-3).
- Branch `feat/windows-w1-server-readiness` at `41f6823`, with uncommitted W1/W2 work: PFX
  certificate support (`env.ts`, `listen.ts`, `server.ts`, `build.mjs`), the operations command
  `apps/api/src/ops/` (`hosctl`), the Windows wrappers `packaging/windows/*.bat` and
  `scripts/ops-integration-test.sh`. Backed up (diff + archive) before any change; nothing was
  reset, cleaned or discarded.
- Existing product: Express API with R1 outpatient modules (auth, staff, patients, scheduling,
  clinical, pharmacy, lab, billing, dashboard, reference data), 5 SQL migrations, shared Zod
  contracts with the 11 roles and 88 permissions, the Expo mobile app (R1 complete except device
  runs, KI-21), and an `apps/web` shell (status page only).
- Docker Desktop was started to reach the development database. Only `hospitalos-mobile-db` was
  started; the reference project's and OutreachOS containers stayed stopped and untouched.

## W1 — Foundation and readiness

### Done

- Reviewed and kept the uncommitted W1 work (PFX bundle as an alternative to PEM files; both-or-
  neither and not-both rules; production HTTPS rule accepts either).
- **Fixed — database journey test drift:** `journey.db.test.ts` failed (422 `INSUFFICIENT_STOCK`,
  5 tablets left) because repeated runs had used up the synthetic stock in `hospitalos_test`. The
  test global setup now tops each seeded batch back up to its opening quantity through a ledgered
  `receipt` movement (stock history stays append-only). No product change.
- **Fixed — demo mode created no demo accounts:** `seedDemoAccounts` and `seedCatalogue` accepted
  only `hospitalos_dev`/`hospitalos_test`, but AD-M-031 made `hospitalos_demo` the demonstration
  database, so `setup.bat` (demo) silently produced a system nobody could sign in to. Both seeds now
  accept the three synthetic databases (`SYNTHETIC_DATABASES`); `hospitalos_prod` stays refused by
  the database check, the `NODE_ENV` check and the `prod` target check.
- **Fixed — lost error messages:** `hosctl` and the operator commands wrote errors with
  `process.stderr.write` and then called `process.exit`, which drops output queued for a pipe (logs,
  scheduled tasks). They now write synchronously.
- **Fixed — PFX bundles Node cannot read:** Node 24 (OpenSSL 3) rejects legacy-encrypted PKCS#12
  (`Unsupported PKCS12 PFX data`, reproduced with LibreSSL's default). Certificate creation now
  requests AES-256-CBC / SHA-256 (`openssl -certpbe/-keypbe/-macalg`; on Windows
  `Export-PfxCertificate -CryptoAlgorithmOption AES256_SHA256`, Windows 10 1709+). PowerShell
  literals are now quoted safely (`psQuote`) so install paths with apostrophes work.
- **Secrets scan:** two lines in `ops-integration-test.sh` built URLs from a shell variable
  (`$SUPER_PW`); rewritten as `${SUPER_PW}` (same shell meaning), which the unchanged scanner
  recognises as a reference. The scanner was not weakened.
- **Advisory GHSA-fc5q-39xc-vjpf (Section 7):** rechecked against the official source.
  GitHub **withdrew** the advisory on 2026-11-18 15:38 UTC; `npm audit` no longer reports it.
  `picomatch` 4.0.7 is still installed in development tooling only (vitest, tinyglobby, fdir, vite;
  `npm audit --omit=dev`: 0 findings). The now-unneeded root exception was removed (the gate itself
  reported it as stale). This is a withdrawal, not a fix; no exception was added or extended, and no
  other finding was suppressed. KI-26 and KI-30 closed.

### Tests run (actual results)

| Check | Result |
|---|---|
| `npm run typecheck` (api, web, contracts) | pass |
| `npm run lint` | pass |
| `npm run format:check` | pass |
| `npm run secrets:check` | pass (357 files) |
| API unit tests | 87/87 pass (was 81; +PFX listener, PFX config rules, ops runtime helpers, real certificate creation loaded by the HTTPS listener) |
| Web unit tests | 3/3 |
| Contracts tests | 9/9 |
| Database tests (`hospitalos_test`) | 71/71 (was 70/71 before the stock fix) |
| `npm run audit` (root) | 0 critical, 0 high, 13 moderate (dev tools, KI-10); production dependencies 0 |
| `npm run mobile:audit` | pass: 5 high from the 2 classified advisories (KI-12) |
| `scripts/ops-integration-test.sh` (macOS, throwaway PostgreSQL 17.11, install path with a space) | 33/33 (was 28/33: demo seeding bug plus three assertions that `pipefail` made fail even when the expected message appeared) |
| `git diff --check` | clean |

## W2 — Windows runtime

### Done

- **Operations command `hosctl`** (`apps/api/src/ops/`, compiled to `app\server\ops\hosctl.js`):
  `setup` (demo or server mode; settings file written once with random secrets, never
  overwritten; folder ACLs via `icacls`; loopback-only PostgreSQL cluster via `initdb` with
  scram-sha-256 and data checksums, or `--existing-postgres`; least-privilege roles `hos_owner` /
  `hos_app`; migrations; reference data; server mode: local CA + server certificate, firewall rule
  limited to the local subnet on domain/private profiles, interactive first Super Administrator
  with a password the operator chooses; demo mode: synthetic accounts printed once), `start`
  (duplicate-instance check, PostgreSQL start, safety backup before pending migrations, log rotation,
  readiness wait, browser launch), `stop` (graceful stop through the loopback control listener,
  then `pg_ctl stop -m fast`; data kept), `health`, `backup` (custom-format dump, SHA-256 sidecar,
  optional AES-256-GCM encryption, verification, retention of its own files only),
  `verify-backup`, `verify-restore` (restores into a temporary isolated database, checks it, drops
  it), `restore` (typed confirmation, safety backup first, previous database kept under a new
  name), `backup-key`, `schedule-backup` (Task Scheduler).
- **Windows wrappers** `packaging/windows/{setup,run,stop,backup,restore,health-check}.bat`:
  Windows 10/11 x64 check, bundled-runtime check, quoted `%~dp0` paths (spaces safe), exit codes
  passed through.
- **Windows smoke test** `scripts/windows-smoke-test.ps1` and CI job `windows` (`windows-2025`):
  runs the real `.bat` files with a managed cluster from the runner's PostgreSQL 17 binaries, in a
  path with spaces: setup, re-run safety, ACL and `pg_hba` checks, run, duplicate start, web app,
  anonymous API refusal, health, backup, restore drill, stop, port release, confirmation-guarded
  restore, restart.

### Not done / pending

- **The Windows smoke test and the CI job have never run.** Pushing is outside this run's
  authority and there is no Windows machine or PowerShell here, so the script was not even
  parse-checked. Status: **written, unexecuted**. First push of the branch will run it.
- Bundled runtimes (AD-M-027) are assembled by the W7 package builder, not committed.

### Tests run

- `scripts/ops-integration-test.sh` on macOS: 33/33 (see W1). Proves the hosctl logic, not Windows.
