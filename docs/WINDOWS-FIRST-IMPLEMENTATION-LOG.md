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

## W3 — Browser foundation

### Done

- **Secure browser session (AD-M-029, now implemented):** `POST /api/v1/auth/web/sessions`,
  `/auth/web/refresh`, `/auth/web/logout` (`apps/api/src/modules/auth/web-session.routes.ts`). The
  refresh token lives only in an `HttpOnly; SameSite=Strict; Path=/api/v1/auth/web` cookie
  (`Secure` and `__Secure-` prefix on HTTPS); the access token is returned in the body and kept in
  JavaScript memory only. Refresh rotates the cookie; reuse of a spent cookie revokes the whole
  session (existing reuse detection). CSRF: the cookie endpoints require an `Origin` equal to the
  server's own origin **and** `X-HOS-CSRF: 1`. Every data endpoint still requires the bearer token,
  so a cookie alone authorizes nothing else. Logout revokes by cookie and clears it. New error code
  `CSRF_REJECTED`; contract `webSessionSchema`. Mobile keeps keystore tokens (unchanged).
- **`apps/web`** (React 19, TypeScript, Vite; no new runtime dependency — `zod` is the version the
  contracts already use): API client with in-memory token, single-flight refresh and idempotency
  keys; history router; permission-filtered sidebar built from one route table (`src/routes.tsx`);
  header with patient search, user, roles, department and DEMO DATA badge; shared UI kit (buttons,
  fields with accessible errors, data table with sorting/paging/filter, modal and confirm dialogs
  with audited reasons, tabs, toasts, metric tiles, patient banner, error boundary); IST and paise
  formatting without floating point; code-split pages (one chunk per screen; shared core 99 kB gzip).
- Role dashboards from `GET /api/v1/dashboard` (server-computed figures only), quick actions and
  tasks filtered by permission; sign-in, forced password change, forgot/reset, account (profile,
  change password, sign out everywhere).

## W4 — Clinical and outpatient workflows

### Done (all on the existing R1 API; no business rule changed)

- Patients: search (audited server-side), registration with duplicate-identity warning and explicit
  confirmation, profile with demographics edit (optimistic version check), allergies, visit
  history, clinical record (chart), invoices; walk-in check-in.
- Reception: appointment day list with filters, check-in, cancel (reason), reschedule (slot picker,
  reason), no-show; booking with department → doctor → live availability; follow-up booking.
- Queue (reception/doctor/nurse scope decided by the server, auto-refresh); doctor consultation
  workspace: history review, notes, documented diagnoses, prescriptions with allergy
  acknowledgement and stock visibility, laboratory orders with charge confirmation, follow-up
  recommendation, completion, addenda, entered-in-error. No diagnostic suggestions.
- Nursing: vitals entry (server range checks), nursing session assignments.
- Pharmacy: queue with filter, dispensing with partial quantities, near-expiry acknowledgement,
  generic substitution where allowed, close/cancel with reason; FEFO and stock rules stay server-side.
- Laboratory: worklist, sample collection with unique barcode, reject sample, processing, result
  entry, verification by a different person (UI and database constraint), return for correction.
- Billing (W4 part): invoice list, invoice detail, issue, payments (cash/card/UPI/bank, typed rupees
  parsed to integer paise), printable receipt, corrections list.
- Administration (existing APIs): staff accounts (create with temporary password, roles with reason,
  enable/disable), doctor hours and fees, service prices, authentication audit log.

### API changes made for the browser (additive, backward compatible)

- `appointment.encounterId` (optional, nullable) so a doctor can continue a consultation.
- `encounter.prescriptions[]` and `encounter.labOrders[]` (optional) so the consultation shows what
  it ordered and its status.

### Bugs found by the new end-to-end tests and fixed

- Nurse vitals page called `GET /appointments/:id`, which nurses may not use (403) — the queue now
  passes the visit context.
- Nursing assignment page expected a full object; the API returns `{ id }`.
- The new encounter summary used a non-existent column (`lab_orders.ordered_at`); caught by the
  browser run (500), fixed, and covered by a new database assertion.
- Long work lists needed a filter (patient, MRN, record number) to find today's patient.

### Tests run (actual results, macOS, Chrome via Playwright 1.64.1, PostgreSQL 17.11)

| Check | Result |
|---|---|
| API unit / web unit / contracts | 87/87, 3/3, 9/9 |
| Database tests | 79/79 (+7 web-session cases, +encounter summary and `encounterId` assertions) |
| Browser E2E `session.spec.ts` | 4/4: generic wrong-password message; reload keeps the session; `document.cookie`, localStorage and sessionStorage hold no token; cookie is HttpOnly/Strict/path-scoped; sign-out survives reload; deep links |
| Browser E2E `roles.spec.ts` | 11/11: each role's sidebar equals what its canonical permissions unlock; dashboard loads without error; a screen outside the role is refused |
| Browser E2E `journey.spec.ts` | 1/1: register → duplicate warning → walk-in → nurse assignment → vitals → consultation (note, diagnosis, prescription, CBC order, follow-up, complete) → dispensing → collect/process/results → verification by a second person → doctor sees the result → invoice with consultation, medicine and test lines → issue → UPI payment → receipt → follow-up booked |
| Mobile app (`npm run mobile:check`) | 304/304, typecheck and lint clean — unchanged by the contract additions |
| Typecheck, ESLint, Prettier, secrets scan, `git diff --check` | clean |

Dependency added: `@playwright/test` 1.64.1 (root devDependency, published 2026-10-14, Apache-2.0;
uses the installed Google Chrome, downloads no browser; not in any production build).
`npm audit --omit=dev`: 0.

## W5 — Business and hospital operations

### Database changes

- `0005_operations.sql`: `invoices.refunded_paise` (CHECK ≤ `paid_paise`), void fields (CHECK: void ⇔
  time and reason); `invoice_discounts`, `refunds` (separation-of-duties CHECKs, gapless refund
  numbers), `expenses`; correction decision notes; stock movement kinds `transfer_out/transfer_in`;
  `suppliers`, `purchase_orders` (+lines, approval by a different person), `goods_receipts` (+lines,
  append-only, each line tied to its stock movement), `stock_transfers`, `equipment`,
  `equipment_allocations` and `maintenance_logs` (append-only); `employee_profiles`,
  `attendance_records`, `leave_requests` (separation of duties), `payroll_records` (frozen once
  finalized, net = gross − deductions); `campaigns`, `campaign_activities`, `enquiries` (consent
  flag, conversion only with a patient), `enquiry_follow_ups`; `messages` (+recipients),
  `notifications`, `notices`, `tasks`. `hos_app` loses UPDATE on every append-only table; no DELETE.
- `0006_catalogue_management.sql`: `GRANT INSERT` on `stock_items`, `medicine_products`,
  `ingredients`, `product_ingredients` to `hos_app` — a deliberate, narrow change so authorized staff
  (`medicine:catalog_manage`) can add catalogue items; existing catalogue rows still cannot be
  rewritten or deleted by the application role.

### API (all permission-guarded with the canonical codes; all writes audited in the same transaction)

- Finance: discount request/decision (drafts only; issued invoices stay frozen by the existing
  trigger), refund request/decision (capped by paid − refunded − already requested; approval records
  the payout), void (issued and unpaid only), correction decision (credit or charge stands; credits
  now reduce what is collectable and can settle an invoice), expenses (submit/decide), finance
  summary by IST business day (collections by method, refunds, discounts, credits, outstanding,
  expenses by category, revenue by source, daily series).
- Inventory: locations, stock items with usable/expired quantities, low-stock and expiry flags,
  item detail with batches and the movement ledger; item creation (medicine or general) and
  reorder/activation; adjustments (never negative; pharmacy vs store permission by location);
  suppliers; purchase orders (request → approval by someone else → partial/complete goods receipt
  into batches); transfers (dispatch by the source location's role, receipt by the destination's);
  equipment registration, allocation history and maintenance log.
- HR: employees (salary only for `payroll:manage`; salary values never written to the audit trail),
  updates, attendance roster (no future dates), leave (own request, decision by another person,
  overlap refused, withdraw), payroll records (draft → finalize; frozen), HR summary.
- Marketing: campaigns and activities, enquiries/referrals, follow-ups (a contact outcome is refused
  without recorded consent), conversion linked to a registered patient, marketing summary. No
  endpoint sends any message.
- Communication: directory, messages and call requests (`call_request:create`), notifications,
  notices (`notice:publish`, notifies everyone), tasks, inbox counts. Lab verification now notifies
  the ordering doctor (no result values in the notification).
- Administration: settings (operational vs security permissions), departments, role matrix
  (read-only by design), system health, full audit search, per-patient access history.
- Reports: operations report (registrations, appointments, visits by department, consultations by
  doctor, lab orders, dispensing, inventory value/low stock/expiring, staff activity, daily series,
  average wait).
- Dashboard: figures for Inventory, HR and Marketing roles; approval and inbox tasks for all.

### Browser

Finance approvals, expenses, finance report; invoice adjustments (discount, refund, void, history);
stock, stock item (batches, ledger, adjust, transfer), purchase orders (create, approve, receive),
suppliers, transfers, equipment; staff directory, attendance, leave, payroll; enquiries, campaigns
(with performance); inbox (messages, call requests, notifications, notices, tasks) and a live header
bell; operations report; hospital settings, departments, roles & permissions matrix, system health,
full audit log, patient access history. Work lists gained a filter (queue included).

### Tests run (actual results)

| Check | Result |
|---|---|
| API unit / web unit / contracts | 87/87, 3/3, 9/9 |
| Database tests | 105/105 (+26 in `operations.db.test.ts`: separation of duties for discounts, refunds, expenses, POs and leave; refund/discount caps; frozen issued invoices; DB refuses refunded > paid; goods receipt partial/complete and over-receipt refusal; ledger equals balances; adjustment floor; location-based transfer permissions; equipment; salary visibility and audit redaction; attendance future-date refusal; frozen payroll; consent before contact; message read state and call-request permission; notices and tasks; settings permissions; access history; report = SQL; **11-role × 27-endpoint permission matrix by direct API call**) |
| Browser E2E (Chrome) | 20/20: session 4, roles 11 (navigation recomputed from canonical permissions for the larger menu), journey 1, operations 4 (discount approval; PO → approval → receipt → stock; leave approval + call request + consent rule; admin pages) |
| Mobile (`npm run mobile:check`) | 304/304 |
| Typecheck, ESLint, Prettier, secrets (458 files), `git diff --check` | clean |
| `npm run audit` | 0 high/critical; production dependencies 0 |

### Not implemented (recorded, not claimed)

- Video meetings (`meeting:create`): no video infrastructure exists; no fake feature was added.
- Break-glass access (`break_glass:use/review`) and day close (`day_close:run`): canonical
  permissions exist but no workflow was built in this run.
- Pharmacy returns (`dispense:return`): not built; dispensing records stay append-only.
- Custom roles: by design the role matrix is the canonical catalogue (read-only).

## W6 — Security and reliability

### Security review of this run's changes (findings and outcomes)

| Area | Finding / check | Outcome |
|---|---|---|
| Browser session | Refresh token only in an HttpOnly, SameSite=Strict, path-scoped cookie; `Secure` + `__Secure-` on HTTPS; access token in memory; cookie endpoints need same Origin **and** `X-HOS-CSRF` | Implemented; DB tests 8/8 and browser test prove no token reaches scripts or storage |
| Reuse / logout | Spent refresh cookie revokes the session; logout revokes by cookie | Tested |
| Idle and absolute expiry | Server-side limits unchanged (`hospital_settings`); expired sessions refuse refresh; the page returns to sign-in with "session ended" | Existing auth DB tests + web flow |
| Authorization | Every new endpoint carries a canonical permission guard; record-level rules in services (message participants only, task assignee/creator, location-specific stock permissions, own leave only, salary only for payroll) | 11-role × 27-endpoint matrix test + targeted 403/404 tests |
| Separation of duties | Discounts, refunds, expenses, purchase orders, leave, corrections, lab verification: decided by someone other than the requester, in code **and** database CHECKs | Tested, including two approvers racing (exactly one payout) |
| Race conditions | Unique / CHECK / FK / serialization errors used to surface as 500 | **Fixed**: mapped to 409/422 with generic messages (no constraint names); privilege errors stay 500 |
| SQL injection | All queries parameterised; `sql.raw` only with constant column names; LIKE patterns escaped | Reviewed |
| XSS | React escaping; no `dangerouslySetInnerHTML`; message bodies rendered as text | Reviewed |
| Headers (live server) | CSP `default-src 'self'`, `frame-ancestors 'self'`, `object-src 'none'`, nosniff, `Referrer-Policy: no-referrer`, COOP/CORP same-origin, no `x-powered-by` | Verified with curl |
| Static files | `/.env`, encoded traversal, `.map` files, `/assets/../../package.json` → 404; no source maps built | Verified |
| CORS | No CORS headers to foreign origins (allow-list empty by default) | Verified |
| Sensitive logging | Request logs keep paths only; salary amounts and message contents are never written to the audit trail | Tested (salary) / reviewed |
| PFX | Legacy-encrypted PFX unreadable by Node 24 | Fixed in W1 (AES-256) |
| Catalogue privilege | `hos_app` gained INSERT (only) on four catalogue tables | Deliberate, documented (0006) |

### Reliability

- **Backup and restore demonstrated on the full W5 schema** (`scripts/ops-integration-test.sh`,
  macOS, compiled build with 7 migrations): 33/33 — backup + SHA-256 + verification, tamper
  detection, restore into an isolated database (then dropped), encrypted backups (AES-256-GCM)
  restore, real restore that removes data written after the backup while keeping the previous
  database under a new name and a safety backup, start and health after restore, stop with data kept.
- **Load test** (`scripts/load-test.mjs`, compiled server + PostgreSQL 17.11 on the development Mac,
  `hospitalos_test` with ~700 patients / 344 appointments / 262 invoices / 6.5k audit rows,
  25 concurrent clients, 300 requests per endpoint): **0 errors in 2,700 requests**.

  | Endpoint | req/s | p50 ms | p95 ms |
  |---|---|---|---|
  | dashboard | 1167 | 19 | 46 |
  | patient search | 1349 | 18 | 23 |
  | queue | 849 | 29 | 36 |
  | appointments (today) | 771 | 31 | 39 |
  | invoices (50 newest) | 75 | 328 | 369 |
  | prescription queue | 104 | 236 | 264 |
  | stock items | 1322 | 18 | 24 |
  | inbox counts | 2642 | 9 | 12 |
  | operations report | 469 | 52 | 63 |

  The invoice list and prescription queue load each row with several queries (R1 code). Loading
  rows concurrently was tried and measured **worse** under load (pool contention), so it was
  reverted; batching these readers is a recorded improvement item (KI-31), not a blocker at
  hospital scale.

### Tests run

API unit 91/91 (+4 error-mapping cases), database 107/107 (+2 concurrency cases), ops drill 33/33,
load test 0 errors.

## W7 — Windows packaging (partial; see final status)

- `scripts/package-windows.mjs --with-node` built `release/HospitalOS-0.3.0-rc.1-win-x64.zip`
  (34.9 MB, 119 entries, SHA-256 in the `.sha256` file next to it). It bundles Node.js v24.20.0,
  verified against nodejs.org SHASUMS256. PostgreSQL is **not** bundled (KI-33).
- Verification on macOS: no secrets, keys, data, node_modules or source maps (the verifier caught
  server source maps, which were then excluded); all required files present; extracted into a clean
  folder whose path contains a space; the extracted hosctl runs and reports "not set up yet";
  `.bat` files use CRLF line endings.
- **Not done:** any run on Windows (KI-32); final delivery report; final recheck of the advisory
  database before release.

## Day 1 of the 72-hour deployment sprint — verification (2026-11-23)

Decisions: multiple Windows PCs, one central Windows server, one PostgreSQL database, no legacy
records, registration at reception. Repository re-inspected (not taken from earlier reports): branch
`feat/windows-w1-server-readiness`, clean tree, in sync with GitHub, CI green on `3aaded1` including
the Windows job. All Day 1 tasks were already implemented in earlier phases; this run verified each
against the code and tests and closed one documentation gap.

| # | Day 1 task | Status | Evidence |
|---|---|---|---|
| 1 | Windows server-readiness foundation | Done | `hosctl` + `.bat` wrappers; Windows smoke test 26/26 on Windows Server 2025 (CI run 45055159838) |
| 2 | Blocking dependency and build issues | None open | Build passes (macOS + Windows CI); audit 0 high/critical, production dependencies 0; picomatch advisory withdrawn, not in the production tree or ZIP |
| 3 | React + Vite frontend foundation | Done | `apps/web`; typecheck, lint, build; code-split pages |
| 4 | Frontend ↔ Express API | Done | All pages use the real API; browser E2E 20/20 against the compiled server and PostgreSQL |
| 5 | PostgreSQL connectivity | Done | Managed cluster (Windows CI) or an installed PostgreSQL service (`--existing-postgres`, macOS drill); connectivity check with service guidance before every start |
| 6 | Secure login, logout, session persistence | Done | HttpOnly SameSite=Strict refresh cookie, in-memory access token, CSRF checks, reload persistence, reuse detection; DB tests and `session.spec.ts` |
| 7 | Administrator, Receptionist, Doctor dashboards | Done | Server-computed role dashboards (all 11 roles); `roles.spec.ts` |
| 8 | HTTPS and trusted certificate requirements | Done (documented, tested on macOS) | HTTPS required in production; hospital PFX import with checks; **new** `CERTIFICATE-REQUIREMENTS.md` (SAN, EKU, key, AES-256 PFX, chain, renewal). Windows server-mode HTTPS not yet run |
| 9 | Clean staging initialization | Done | Staging = demo mode on a separate computer/PostgreSQL (`hospitalos_demo`); production refuses demo data; second installation on one PostgreSQL refused; cross-database restore refused |
| 10 | Backup and health-check foundations | Done | Verified, encrypted (server mode), second-destination backups; restore drill; health check incl. PostgreSQL network exposure. Windows: backup + restore drill passed in CI |

Tests run today (macOS): build, check (API 95/95, web 3/3, contracts 9/9), database 122/122, browser
E2E 20/20, mobile 304/304, audit (0 high/critical), ops drill 48/48.

Remaining blockers (Day 2–3 and hospital actions): Windows 11 and an installed PostgreSQL service on
Windows; server-mode HTTPS/firewall on the real server; LAN workstation testing; hospital master
data; privacy-notice approval; clinical acceptance; management authorization. Real patient records
and production registration remain disabled.
