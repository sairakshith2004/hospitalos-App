# HospitalOS test report (client demonstration build)

Run on 2026-11-22 on **macOS** (Node 24.20.0, PostgreSQL 17.11, Google Chrome via Playwright
1.64.1), against the synthetic test database. **No test has run on Windows** (see the end).

| Suite                                                                                      | Command                                 | Result                                     |
| ------------------------------------------------------------------------------------------ | --------------------------------------- | ------------------------------------------ |
| Production build (web + server)                                                            | `npm run build`                         | pass                                       |
| Secrets scan, TypeScript, ESLint, Prettier                                                 | `npm run check`                         | pass                                       |
| API unit and HTTP tests                                                                    | (part of `npm run check`)               | 91 / 91                                    |
| Web unit tests                                                                             | (part of `npm run check`)               | 3 / 3                                      |
| Shared contracts tests                                                                     | (part of `npm run check`)               | 9 / 9                                      |
| Database and API integration tests                                                         | `npm run test:db`                       | 107 / 107                                  |
| Browser end-to-end tests                                                                   | `npx playwright test` (apps/web)        | 20 / 20                                    |
| Mobile app (typecheck, lint, Jest)                                                         | `npm run mobile:check`                  | 304 / 304                                  |
| Operations drill (setup with an existing PostgreSQL, start, health, backup, restore, stop) | `scripts/ops-integration-test.sh`       | 36 / 36                                    |
| Load test (25 concurrent clients)                                                          | `scripts/load-test.mjs 25 300`          | 0 errors in 2,700 requests                 |
| Dependency audit                                                                           | `npm run audit`, `npm run mobile:audit` | 0 high/critical; production dependencies 0 |

## What the key tests prove

- **Outpatient workflow (browser):** register → duplicate warning → walk-in → nurse vitals → doctor
  notes, diagnosis, prescription, lab order, follow-up → pharmacy dispensing (stock updated) → lab
  sample, results, verification by a second person → doctor sees results → invoice issued → UPI
  payment → receipt → follow-up booked. Each step is done by the owning role in the real UI.
- **Permissions:** every one of the 11 roles was checked against 27 operations endpoints by direct
  API calls (the server answers 403 exactly when the role lacks the permission), plus Release 1 role
  probes. Each role's menu equals what its permissions allow.
- **Cross-user access:** another doctor cannot read, write to, start, complete or cancel a
  colleague's consultation or prescription; an unassigned nurse cannot open a chart until assigned
  to that session; reception (no permission) and pharmacy (no care relationship) cannot open charts;
  one user cannot touch another's notifications; clinical reads are audited.
- **Certificates:** a CA-issued certificate naming the server is accepted and installed (old one
  kept); a wrong passphrase, another address or an expired certificate is refused.
- **Migration check:** synthetic export classified correctly (invalid dates/sex/phone rejected,
  reused record numbers rejected, same person twice and existing HospitalOS patients flagged for
  review); the database is unchanged.
- **Greenfield set-up:** doctor profiles only for active staff with the Doctor role and a clinical
  department; services and laboratory tests (with parameters and reference ranges) created by the
  permitted roles only, duplicates refused, all audited; hospital profile stored for receipts.
- **Consent:** once a privacy notice is published, registration without acknowledging that exact
  version is refused; consent (version, time, recorder) is stored and audited; a new version can be
  acknowledged later; two patients may share a phone number and get different MRNs.
- **Sessions:** after a page reload the user stays signed in, yet no token is readable by scripts or
  stored in the browser; sign-out survives reload; cross-site requests are refused.
- **Money and stock:** separation of duties for discounts, refunds, expenses and purchase orders;
  two approvers racing pay a refund once; stock never goes negative; the ledger equals the balances.
- **Operations:** setup with an installed PostgreSQL (never managed or stopped by HospitalOS), the
  PostgreSQL tools folder saved in the settings, a clear message when the PostgreSQL service is down,
  verified backups, tamper detection, a restore drill, encrypted backups, a real restore that keeps
  the previous database, stop with data kept.

## Not tested

- **Windows:** the `.bat` scripts, Windows certificate creation, firewall, folder permissions and an
  installed Windows PostgreSQL service have not been executed. A Windows smoke test
  (`scripts/windows-smoke-test.ps1`) and a CI job exist but have not run. **Windows validation is
  pending.**
- Multiple client PCs over a real network, and HTTPS through the Windows-generated certificate.
- Android device runs of the mobile app.
