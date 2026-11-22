# HospitalOS controlled production pilot — readiness log

Started 2026-11-22. Branch `feat/windows-w1-server-readiness` at `335fa68`, clean working tree.
Environment: macOS, Node 24.20.0, PostgreSQL 17.11 (Docker, loopback only). **No Windows machine
available.** Real patient records were **not** used at any point: all data is synthetic.

## Phase 1 — audit (before any change)

### Working (re-verified, with evidence from 2026-11-20 runs and today's checks)

- API, 7 migrations, shared contracts, 11 canonical roles / 88 permissions. Full test suite green
  (API 91, DB 107, browser E2E 20, mobile 304, ops drill 36).
- Authentication: argon2id hashing, lockout after 5 failures per account+IP (tested), per-IP
  failure limit, idle (30 min) and absolute (12 h) expiry, forced change of temporary passwords.
- **Browser session refresh issue (KI-18) is already resolved for `apps/web`:** the refresh token is
  an HttpOnly SameSite=Strict cookie and a reload restores the session (browser test
  `session.spec.ts`). KI-18 only still applies to the old Expo web preview, which is not a release
  target.
- RBAC enforced server-side on every endpoint (11-role × 27-endpoint matrix test).
- Audit trail append-only, written in the same transaction as each change.
- HTTPS listener (TLS 1.2+), refused-to-start rule for production on a network address without TLS.
- Backup/restore drill passes on macOS (backup, checksum, tamper detection, isolated restore,
  encrypted backup, real restore keeping the previous database).
- Picomatch GHSA-fc5q-39xc-vjpf: withdrawn by GitHub on 2026-11-18. Not in the production
  dependency tree (`npm ls picomatch --omit=dev`: empty) and **0 files in the Windows ZIP's `app/`**
  reference it. It is a development tool dependency only. Not a release blocker. No exception
  exists or was added.

### Blockers found

| # | Blocker | Kind | Can be closed in this sprint? |
|---|---|---|---|
| B1 | HTTPS only with a self-generated local CA; no way to install a certificate issued by the hospital's trusted CA | Technical | Yes |
| B2 | Nothing checks that an installed PostgreSQL is not listening on the network | Technical | Yes |
| B3 | Cross-user resource access (one doctor reaching another doctor's consultation, an unassigned nurse reaching a chart) is enforced in code but not covered by explicit tests | Technical (evidence) | Yes |
| B4 | No incident-response procedure | Documentation | Yes |
| B5 | No data-migration tooling: no mapping template, validation, duplicate detection or reconciliation report | Technical | Validation/reconciliation: yes. Importing records: deliberately not built without hospital authorization |
| B6 | No clinical acceptance (UAT) script with sign-off | Documentation | Script yes; sign-off needs hospital staff |
| B7 | No Go/No-Go checklist | Documentation | Yes |
| B8 | No dedicated-server hardening and rollback / manual-fallback procedure | Documentation | Yes |
| B9 | Windows installation and restart never executed | Environment | **No** (no Windows machine) |
| B10 | No independent security assessment, privacy/legal approval, management/clinical authorization | Organisational | **No** (hospital decisions) |
| B11 | The local development database's demo accounts share one password set at the owner's request | Development only | Not a pilot issue (demo accounts are refused in production); recorded |

## Phases 2–8 — changes made

| Blocker | Change | Files |
|---|---|---|
| B1 Trusted HTTPS | `setup --tls-pfx <file>` and `hosctl import-certificate <file>`: opens the PFX, refuses wrong passphrase / not-yet-valid / expired / not naming the server address; installs as `data\certs\server.pfx` keeping the previous one as a dated backup; warns if self-signed or expiring within 30 days | `apps/api/src/ops/runtime.ts`, `apps/api/src/ops/hosctl.ts`, `apps/api/test/ops-runtime.test.ts` |
| B2 PostgreSQL exposure | `health-check` reads `listen_addresses`; anything beyond loopback is a **critical failure in server mode** (warning in demo) | same |
| B3 Cross-user authorization | 7 new DB tests (doctor ↔ doctor, unassigned vs assigned nurse, reception, pharmacy, notifications, audit of clinical reads). All passed first run: enforcement already existed; this adds evidence | `apps/api/test/db/cross-user.db.test.ts` |
| B4 Incident response | Procedure with contacts, containment table, audit investigation, recovery, notification (DPDP Act 2023 / CERT-In — legal to confirm) | `packaging/windows/docs/INCIDENT-RESPONSE.md` |
| B5 Migration | Read-only `hosctl migration-check <csv> <mapping>`: mapping file, live registration rules, duplicates inside the file and against HospitalOS (same rule as registration), source record-number uniqueness, reconciliation report (`ready + review + rejected = rows`). **No importer was built** (needs hospital authorization). Clinical and financial history migration not supported (documented) | `apps/api/src/migration/check.ts`, `apps/api/src/cli/migration-check.ts`, `apps/api/test/db/migration-check.db.test.ts`, `packaging/windows/docs/DATA-MIGRATION.md`, `migration-mapping.example.json` |
| B6 UAT | 17-step script with sign-off for clinical, nursing, pharmacy, lab, finance and IT leads | `packaging/windows/docs/CLINICAL-ACCEPTANCE-TESTING.md` |
| B7 Go/No-Go | Checklist with status and owners | `packaging/windows/docs/GO-NO-GO.md` |
| B8 Server, rollback, fallback | Dedicated-server checklist; rollback table; paper fallback with re-entry | `packaging/windows/docs/DEDICATED-SERVER.md`, `ROLLBACK-AND-FALLBACK.md` |

Also: `README-WINDOWS.md` (pilot section, health line, procedures), package builder requires the
pilot documents and the migration command, ops drill extended.

## Test evidence (2026-11-22, macOS)

| Suite | Result |
|---|---|
| Build, typecheck, lint, Prettier, secrets scan | pass |
| API unit/HTTP | 94/94 (+3: certificate import ×2, exposure check) |
| Database / API integration | 117/117 (+7 cross-user, +3 migration check) |
| Browser E2E (Chrome) | 20/20 |
| Mobile | 304/304 |
| Ops drill | 41/41 (+5: exposure line, migration check ran, classification, report, nothing imported) |
| Dependency audit | production dependencies 0 findings; 0 high/critical overall |

## Unresolved risks

- Windows never executed (B9). Certificate creation, folder ACLs, firewall, Task Scheduler and the
  installed-PostgreSQL path are unverified on Windows.
- No independent security assessment, privacy/legal approval, UAT sign-off or management
  authorization (B10).
- Data migration: validation only; no import; clinical and financial history not migratable.
- Single server: no high availability; recovery depends on backups being copied off the server.
- KI-31 (two list endpoints slower under heavy load), KI-34 (modules not built).

## Final decision

**NO-GO for real patient records.** HospitalOS stays in staging / restricted non-production mode with
synthetic data. Conditions met: 3, 4 and 11 (documented), plus 2 for the code itself. Conditions not
met: 1, 5 (Windows / second machine), 6, 7, 8, 9, 10 — see `GO-NO-GO.md`. No merge, push or deployment
was performed.
