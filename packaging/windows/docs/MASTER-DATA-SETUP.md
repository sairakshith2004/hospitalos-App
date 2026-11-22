# Hospital master-data setup (new hospital, clean production database)

A new production database contains **only** the 11 roles, the 88 canonical permissions and one
"Administration" department. Every value below must come from the hospital (approved rate card,
staff list, laboratory reference ranges). HospitalOS ships no hospital configuration or prices.
**Do not register patients** until production activation is authorized (`GO-NO-GO.md`).

## Two separate environments

| | Staging (training, testing) | Production |
|---|---|---|
| Computer / PostgreSQL | A **separate** computer with its own PostgreSQL | The dedicated hospital server |
| Setup | `setup.bat --existing-postgres` (demo mode) | `setup.bat --existing-postgres --mode server --host <IP> --tls-pfx <cert>` |
| Database | `hospitalos_demo` | `hospitalos_prod` |
| Data | Synthetic only (demo accounts, synthetic catalogue) | Real hospital configuration; real patients only after activation |

Safeguards (enforced, tested): production refuses demo accounts and the synthetic catalogue; setup
refuses to install a second HospitalOS on a PostgreSQL that already holds one; a restore is refused
when the backup came from a different database (read from inside the backup), so synthetic data
cannot enter production and real data cannot enter staging.

## Order of work (production)

| # | What | Where | Who (role) |
|---|---|---|---|
| 1 | Server set-up, hospital name, certificate, first Super Administrator | `setup.bat` (server mode) | IT |
| 2 | Hospital profile: address, phone, registration no., GSTIN, receipt footer | Administration › Hospital settings | Super Admin / Administrator |
| 3 | **Privacy notice** approved by the privacy officer / legal counsel, with a version | Administration › Hospital settings › Patient privacy notice | Administrator |
| 4 | Operational settings: near-expiry alert days, prescription validity, follow-up windows | Hospital settings | Administrator |
| 5 | Security settings: session timeouts, lockout | Hospital settings › Security | Super Admin |
| 6 | Departments (clinical and support) | Administration › Departments | Administrator |
| 7 | Staff accounts — one per person, never shared; temporary password changed at first sign-in | Administration › Staff accounts | HR / Super Admin |
| 8 | Roles for each account (canonical roles; reason recorded) | Staff accounts › Roles | Super Admin |
| 9 | Doctor profiles: department, specialty, medical council registration no., slot length, consultation fee | Administration › Doctors & schedules › **Add doctor** | Administrator |
| 10 | Doctor consulting hours (weekdays, times, slot length) — these create the bookable appointment slots | Doctors & schedules › Add hours | Administrator |
| 11 | Services and rates (procedures, other charges) | Administration › Service prices › **New service** | Finance / Administrator |
| 12 | Laboratory tests: code, sample type, turnaround, rate, parameters with approved reference ranges | Administration › **Laboratory tests** | Administrator (with the laboratory head) |
| 13 | Suppliers | Inventory › Suppliers | Inventory |
| 14 | Medicine and consumable catalogue (brand, form, route, ingredient, strength, unit, reorder level) | Inventory › Stock › New item | Inventory / Pharmacist |
| 15 | Opening stock: purchase order → approval → goods receipt with batch and expiry | Inventory › Purchase orders | Inventory, Administrator (approval) |
| 16 | Nurse session assignments | Clinical › Nursing sessions | Administrator |
| 17 | Verify: each role signs in and sees its screens; `ROLE-PERMISSION-REPORT.md` | — | IT + department leads |

Built-in, not configurable in this release: payment methods (cash, card, UPI, bank transfer); invoice
and receipt numbers (gapless per Indian financial year, e.g. `RCP/2026-27/000001`); currency INR;
time zone Asia/Kolkata; appointment slots come from each doctor's hours and slot length.

Every master-data change asks for a reason and is recorded in the audit log (Administration ›
Audit log), so the configuration history can be reviewed at go-live.

## Patients

- The **MRN is the only patient identifier.** Phone numbers are contact details (a family may share
  one) and Aadhaar is not collected or used as an identifier.
- Registration shows possible duplicates (same phone and date of birth, or similar name and date of
  birth) for a person to decide; records are never merged automatically.
- Once a privacy notice is published, registration requires the patient's acknowledgement of that
  version and records who recorded it and when. A new notice version can be acknowledged later on
  the patient page.
