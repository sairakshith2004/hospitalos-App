# HospitalOS Windows-first — final delivery report

Date 2026-11-20 · branch `feat/windows-w1-server-readiness` (not pushed, not merged) · version
`0.3.0-rc.1`. Every result below was produced on macOS (Node 24.20.0, PostgreSQL 17.11, Chrome).
**No part of this has run on Windows.** Detailed per-phase evidence:
[WINDOWS-FIRST-IMPLEMENTATION-LOG.md](WINDOWS-FIRST-IMPLEMENTATION-LOG.md).

## 1. Overall status

**Development candidate, with Windows acceptance pending.** All seven phases have been implemented.
Acceptance criteria 1–15 and 17 are met on macOS. Criterion 16 (Windows) is **explicitly pending**:
a smoke test and a CI job exist but have not run. This is not a production-ready hospital system
(see §20).

## 2. Architecture

One server process (`node app/server/server.js`) serves the Express API under `/api` and the built
React app at `/` over HTTPS. PostgreSQL 17 listens on `127.0.0.1` only. The server connects as the
least-privilege `hos_app`; migrations run as `hos_owner`. Browsers on the LAN reach port 8443 only.
The Expo mobile app uses the same API. `hosctl` (behind the `.bat` files) manages setup, the
cluster, start/stop, health, backup and restore.

## 3. Folder structure

`apps/api` (API, migrations, `ops/hosctl`), `apps/web` (browser app, `e2e/`), `apps/mobile`
(unchanged), `packages/contracts` (shared schemas, 11 roles, 88 permissions), `packaging/windows`
(`.bat` files, README-FIRST, operator docs), `scripts` (package builder, ops drill, load test,
Windows smoke test, audits), `docs`.

## 4. Modules

| Module | Status |
|---|---|
| 1 Authentication & staff | Done. Browser sessions use an HttpOnly cookie, lockouts, idle/absolute expiry, forced password change, administrator-assisted reset (`hosctl reset-password`) |
| 2 Patients | Done. MRN, duplicate warning, profile, allergies, visits, chart, access history |
| 3 Reception & appointments | Done. Availability, booking, walk-in, check-in, queue, cancel/reschedule/no-show, follow-ups |
| 4 Doctor | Done. Notes, documented diagnoses, prescriptions, lab orders, follow-up, completion, addenda. No diagnostic automation |
| 5 Nursing | Done. Vitals, session assignments, tasks via inbox |
| 6 Pharmacy | Done. Queue, FEFO dispensing, partial, substitution, near-expiry acknowledgement, stock never negative. **Returns not built** |
| 7 Laboratory | Done. Barcode, processing, results, second-person verification, doctor notified |
| 8 Billing & finance | Done. Invoices, payments, receipts, discounts/refunds with approval, void, correction credits, expenses, reports (integer paise) |
| 9 Inventory & procurement | Done. Catalogue, stock/ledger, suppliers, PO approval, goods receipt, transfers, adjustments, equipment and maintenance |
| 10 HR | Done. Directory, profiles (salary for payroll only), attendance, leave, payroll records |
| 11 Administration | Done. Settings, departments, role matrix (read-only by design), staff, prices, schedules, audit, system health |
| 12 Marketing | Done. Enquiries (consent enforced), referrals, campaigns, activities, summary. Nothing is sent |
| 13 Analytics | Done. Dashboards per role, finance/operations/marketing/HR summaries, all from SQL |
| 14 Communication | Done. Messages, call requests, notifications, notices, tasks. **No video** (no infrastructure) |

## 5. Roles and permissions

There are 11 roles over the 88 canonical permissions (unchanged; one catalogue in
`packages/contracts`). The server enforces every endpoint. Proven by: an 11-role × 27-endpoint
direct-API matrix test (DB), R1 role probes, and a browser test checking that each role's menu
equals what its permissions unlock.

## 6. Patient workflow demonstration

`apps/web/e2e/journey.spec.ts` passes in Chrome. It covers all 20 steps, each done by the owning
role through the UI against PostgreSQL, including the duplicate warning, a second-person lab
verification, a UPI payment, a receipt and the follow-up booking. `journey.db.test.ts` covers the
same at API level.

## 7. Database changes

Migrations `0005_operations.sql` (W5 tables, separation-of-duties CHECKs, append-only ledgers,
frozen payroll, refund cap) and `0006_catalogue_management.sql` (narrow INSERT grant). Seven
migrations in total, applied to `hospitalos_dev` and `hospitalos_test`.

## 8. API summary

New: browser session endpoints; finance, inventory, HR, marketing, communication, administration
and report modules; `appointment.encounterId`; encounter orders. All changes are additive for the
mobile app.

## 9. Frontend summary

React 19 + Vite with no new runtime dependency. Code is split per screen (shared core about 68 kB
gzip). There is a shared UI kit, permission-filtered navigation, IST and paise formatting, and
accessible forms/tables/dialogs.

## 10. Security measures

See the W6 table in the log: cookie and CSRF design, CSP and security headers verified live,
traversal probes, no CORS, parameterised SQL, separation of duties in code and DB, race-condition
error mapping, redacted logs, HTTPS required in production, loopback-only PostgreSQL, no default
admin password.

## 11. Dependency audit (rechecked 2026-11-20, after packaging)

- Root: 0 critical, 0 high, 13 moderate (dev tools, KI-10).
- Production dependencies: 0.
- Mobile: 5 high from 2 classified advisories (KI-12, bundle mitigated).
- GHSA-fc5q-39xc-vjpf: **withdrawn by GitHub 2026-11-18**. The exception was removed; picomatch is
  unchanged and dev-only. This is not a fix.
- Added: `@playwright/test` 1.64.1 (dev only).

## 12. Tests (actual results)

| Command | Result |
|---|---|
| `npm run check` (secrets, typecheck, lint, Prettier, unit) | pass. API 91/91, web 3/3, contracts 9/9 |
| `npm run test:db` | 107/107 |
| `npx playwright test` (apps/web) | 20/20 |
| `npm run mobile:check` | 304/304 |
| `scripts/ops-integration-test.sh` | 33/33 |
| `scripts/load-test.mjs 25 300` | 0 errors in 2,700 requests |
| `git diff --check` | clean |

## 13. Windows testing

**None performed.** `scripts/windows-smoke-test.ps1` and the `windows-2025` CI job are written but
have not run (and were not parse-checked: no PowerShell here). Windows-specific code paths
(`icacls`, `netsh`, PowerShell certificate creation, Task Scheduler, `cmd` wrappers) are
unverified.

## 14. Backup and restore

Demonstrated on macOS against the 7-migration schema:

- backup and checksum
- tamper detection
- restore into an isolated database
- encrypted backup restore
- a real restore that discards later data, keeps the previous database and takes a safety backup
- restart afterwards

The drill on a second machine (architecture requirement) is still pending.

## 15. Package

`release/HospitalOS-0.3.0-rc.1-win-x64.zip`: 34.9 MB, 119 entries, built from commit `d773949`,
SHA-256 `0c5bb015298c061c6550b6c7e6c930bedcec1865ba78a1286189bfc6b95b9c34`. It contains Node.js
v24.20.0 (checked against nodejs.org's published checksums). PostgreSQL is **not** included
(KI-33). The builder scanned it for forbidden content and extract-tested it in a clean folder.
Rebuild with `node scripts/package-windows.mjs --with-node`.

## 16. Launch

Extract the ZIP, then add the PostgreSQL 17 binaries to `runtime\pgsql`. Then:

- **Demo:** run `setup.bat`, then `run.bat`.
- **Server:** run `setup.bat --mode server --host <LAN IP>` as Administrator, then `run.bat`.

## 17. Stop

`stop.bat` performs a graceful server stop, then `pg_ctl stop -m fast`. Data is kept.

## 18. Multiple computers

See `packaging/windows/docs/MULTI-COMPUTER-SETUP.md`: fixed IP, server mode, firewall rule (local
subnet), and `HospitalOS-Local-CA.cer` installed on each client; then open `https://<IP>:8443`.

## 19. Known limitations

KI-31 (two slower list endpoints under heavy load), KI-32 (Windows unverified), KI-33 (PostgreSQL
not bundled), KI-34 (video, break-glass, day close, pharmacy returns not built), KI-1/KI-21 (no
Android device run). The role matrix is not editable by design. There is no Windows service (start
via Task Scheduler).

## 20. Production blockers

1. Windows acceptance: run the smoke test and CI job on Windows 11, including multi-user LAN access
   and restart.
2. Verified PostgreSQL runtime distribution.
3. Restore drill on a second machine.
4. Independent security assessment.
5. Clinical workflow validation.
6. Privacy and legal review.
7. Disaster-recovery validation.
8. Organisational approval and formal acceptance testing.

Until all are complete: synthetic data only.

## 21. Commits (on top of `41f6823`)

`d288b29` W1 · `e64b387` W2 ops · `5863f45` Windows smoke test/CI · `36f52f1` W3+W4 · `0f1c715` W5 ·
`3db2282` W6 · `765350c` format · `b8bf68e` W7 builder/docs · `d773949` package fix · `f8432a1`
W7 log · plus this report. Nothing was pushed, merged or deployed.
