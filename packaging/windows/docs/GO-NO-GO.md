# Go / No-Go checklist — real patient data

Real patient data may be entered only when **every** row is "Met" with evidence and a named approver.
Any other answer keeps HospitalOS in staging / restricted non-production use with synthetic data.

| # | Condition | Status at hand-over (2026-11-22, greenfield deployment) | Evidence / owner |
|---|---|---|---|
| 1 | HTTPS operational on the pilot server with a trusted certificate | **Not met** — supported and tested on macOS (`import-certificate`, HTTPS listener); not yet run on the Windows server | IT: install, open from a client without warnings |
| 2 | No unresolved critical security issues | **Met for the code** (0 critical/high in production dependencies; security review in the implementation log). **Independent security assessment not done** | Hospital: commission assessment |
| 3 | Authentication and session tests passed | **Met (macOS)** — DB and browser tests | `TEST-REPORT.md` |
| 4 | Authorization tests for all enabled roles passed | **Met (macOS)** — 11 roles × endpoints, cross-user tests | `TEST-REPORT.md` |
| 5 | Successful backup and restoration | **Met on macOS; not met on Windows / second machine** | IT: restore drill on a second machine |
| 6 | Clean production database initialized and master data verified (greenfield: no legacy import) | **Not met** — initialization and the master-data API/screens are built and tested on macOS; the hospital's configuration has not been entered or verified | Administrator + department leads (`MASTER-DATA-SETUP.md`) |
| 6a | Privacy notice approved and published; consent recorded at registration | **Not met** — feature built and tested; notice text needs privacy/legal approval | Privacy officer |
| 7 | Windows installation and restart tested | **Partly met** — setup, run, health check, backup, restore, stop and restart passed 26/26 on Windows Server 2025 (GitHub CI). Not yet: the hospital's Windows server, an installed PostgreSQL service, server mode (HTTPS, firewall) and LAN workstations | IT: `DEDICATED-SERVER.md`, `scripts/windows-smoke-test.ps1` on the real server |
| 8 | Outpatient workflow UAT signed off | **Not met** — script provided | Clinical leads (`CLINICAL-ACCEPTANCE-TESTING.md`) |
| 9 | Privacy and legal approvals | **Not met** | Privacy officer, legal counsel |
| 10 | Hospital management and clinical authorization | **Not met** | Management, medical superintendent |
| 11 | Rollback and manual fallback documented | **Met (documented)**; not yet rehearsed | `ROLLBACK-AND-FALLBACK.md`; IT to rehearse |

## Decision

**NO-GO for real patient data.** Approved use: staging / training on the pilot server with
synthetic data only, after rows 1, 5 and 7 are completed by hospital IT.

| | Name | Signature | Date |
|---|---|---|---|
| Decision recorded by | | | |
| Re-assessment date | | | |
