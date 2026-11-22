# Greenfield Windows LAN deployment — implementation log

Started 2026-11-22 on branch `feat/windows-w1-server-readiness` at `912965c` (clean tree). No legacy
patient data exists; the production database starts empty and patients are registered as they
arrive. Testing uses synthetic data only. **No Windows machine is available to the developers.**

## 1. Assessment (before changes)

**Exists and is reused:** central server process (API + web app) with PostgreSQL on loopback;
browser access from workstations; HTTPS with a local CA or a hospital-issued certificate
(`--tls-pfx`); firewall rule limited to the local subnet; health check that fails if PostgreSQL is
reachable from the network; individual staff accounts with canonical roles; HttpOnly browser
sessions; backend authorization and audit trail; owner-only settings file; `run/stop/health-check/
backup/restore.bat`; verified, optionally encrypted backups and restore with a safety copy; the full
outpatient workflow (browser-tested). Production database purpose name `hospitalos_prod` is enforced;
demo accounts and the synthetic catalogue are refused there. A new production database contains only
roles, the 88 permissions and one "Administration" department — no invented hospital configuration.

**Missing for a greenfield hospital (gaps G1–G6):**

| # | Gap |
|---|---|
| G1 | Doctor profiles, services (with rates) and laboratory tests could only be created by the synthetic seed — a new hospital could not configure itself |
| G2 | No privacy notice / consent recording at registration |
| G3 | Hospital profile (address, phone, registration numbers, receipt footer) not configurable; receipts show only the name |
| G4 | Nothing prevents restoring a staging (synthetic) backup into the production database |
| G5 | Backups not encrypted by default in server mode; no separate (second) backup destination |
| G6 | Hospital name not captured at setup (placeholder name in a new database) |

**Cannot be done here:** Windows execution and workstation testing, clinical acceptance, management
approval (see the Go/No-Go checklist).

## 2. Changes

| Gap | Change | Main files |
|---|---|---|
| G1 | `POST /doctors` (schedule + fee permissions; staff account must hold the Doctor role; clinical department; unique registration no.), `POST /services` (`price:manage`), `POST /lab-tests` (settings + price permissions; test, service and parameters in one transaction). Screens: **Add doctor**, **New service**, new **Laboratory tests** page. All audited with a reason | `reference.service.ts`, `reference.routes.ts`, `0007_greenfield_setup.sql` (INSERT grant on lab tables), `apps/web/src/pages/admin/*` |
| G2 | Privacy notice (version + text) in hospital settings; registration requires acknowledgement of the current version once published (server rule); consent version/time/recorder stored on the patient; `POST /patients/:id/consent` for new versions; shown on registration and the patient page. Phone and Aadhaar are not identifiers (MRN only) | `patients.service.ts`, `patients.routes.ts`, `administration.ts`, `RegisterPatient.tsx`, `PatientProfile.tsx`, `Settings.tsx` |
| G3 | Hospital address, phone, email, registration no., GSTIN, receipt footer; shown on receipts | `0007`, `administration.ts`, `Receipt.tsx` |
| G4 | Restore refuses a backup whose **internal** source database differs from the target (staging ↔ production); setup refuses a second installation on a PostgreSQL that already holds one (before writing anything) | `backup.ts`, `hosctl.ts` |
| G5 | Server mode creates the backup encryption key at setup (encrypted backups by default); `BACKUP_COPY_DIR` second destination with re-verification and retention | `envfile.ts`, `hosctl.ts` |
| G6 | Server setup asks for the official hospital name (audited) | `hosctl.ts` |

Also: `docs/ROLE-PERMISSION-REPORT.md` generated from the code (`scripts/role-report.ts`);
`MASTER-DATA-SETUP.md`; README-WINDOWS, MULTI-COMPUTER-SETUP (internal DNS), DEDICATED-SERVER and
GO-NO-GO updated for the greenfield deployment. Two pre-existing test bugs fixed in
`safety.db.test.ts`: availability was read for the slot's UTC date instead of its IST date, which
failed one test after 18:30 IST and made another assertion pass vacuously.

## 3. Test evidence (2026-11-22, macOS, synthetic data)

| Suite | Result |
|---|---|
| Build, typecheck, lint, Prettier, secrets | pass |
| API unit | 95/95 |
| Database / API integration | 122/122 (+5 greenfield: doctors, services, lab tests, hospital profile, consent) |
| Browser E2E (Chrome) | 20/20 |
| Mobile | 304/304 |
| Ops drill | 48/48 (+7: second backup copy ×3, cross-database restore refused, second installation refused ×3) |
| Dependency audit | 0 high/critical; production dependencies 0 |

## 4. Status and decision

Built and verified on macOS: central server, clean production initialization (only roles,
permissions, one department), master-data setup, registration with consent, the full outpatient
workflow, backups (encrypted, second copy, verified) and restore drills.

**Not done (cannot be done by the developers):** Windows installation and restart, workstation
testing over the hospital LAN, the trusted certificate on the real server, entering and verifying
the hospital's master data, privacy-notice approval, clinical acceptance, management approval.

**Decision: staging deployment only. Live patient registration stays disabled** (no patients may be
registered in `hospitalos_prod`) until every condition in `GO-NO-GO.md` is met and signed.

## 5. First Windows execution (2026-11-22/23, GitHub Actions `windows-2025`)

The branch was pushed at the owner's request, which ran the Windows CI job for the first time.

| Run | Result | Finding |
|---|---|---|
| 45051794096 | Windows job failed in unit tests (93/95) | A new test asserted a POSIX file mode (`0600`); Windows reports `0666`. Test fixed (`f77dc96`) |
| 45052103515 | Unit tests and build passed; smoke test hung 28 min, cancelled | **Real defect:** `runTool` waited for `'close'`, but `postgres.exe` inherits `pg_ctl start`'s pipes, so `setup.bat` never returned. Fixed to finish on `'exit'` (`2d866f8`); smoke test now limits each script to 5 min and prints its output |
| 45055159838 | **All jobs passed**; Windows unit 94 + 1 skipped; smoke test **26/26** | — |

All ZIPs built before `2d866f8` contain the hang; the Windows packages were rebuilt.
