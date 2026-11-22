# Rollback and manual fallback

## 1. Before every change (upgrade, migration, settings)

1. `backup.bat` and confirm "Verified".
2. `hosctl verify-restore` on that backup (restore drill) and note the result.
3. Copy the backup (and key) off the server.

## 2. Rolling back

| What went wrong | Rollback |
|---|---|
| New HospitalOS version misbehaves | `stop.bat`; put back the previous `app\` and `runtime\node\` folders (keep them until the new version is accepted); restore the backup taken just before the upgrade (database updates are not reversible in place); `run.bat` |
| A data migration import was wrong | `stop.bat`; `restore.bat` with the pre-migration backup. The current database is kept as `<db>_pre_restore_<time>` for investigation |
| Settings change broke start-up | Undo the edit in `config\hospitalos.env` (keep a copy before editing); `run.bat` |
| Certificate replacement failed | `import-certificate` kept the old one as `data\certs\server.pfx.<time>.bak`: rename it back to `server.pfx` (and the matching `.pass`), restart |

A rollback to a backup loses entries made after it. Re-enter them from the manual fallback records.

## 3. Manual fallback (HospitalOS unavailable)

Keep a printed pack at every department; check it monthly.

- **Registration:** paper registration forms with a pre-printed temporary number range
  (e.g. `TMP-0001…`); write the temporary number on every later document.
- **Doctor:** paper OPD prescription and lab requisition pads.
- **Pharmacy:** dispense against paper prescriptions; record batch and quantity in a stock register.
- **Laboratory:** sample register with the temporary number; paper result slips signed by the
  verifying technician.
- **Billing:** pre-numbered manual receipt book; note payment method.
- **Afterwards:** register each patient in HospitalOS (search first, to avoid duplicates), enter
  visits, prescriptions, dispensing, results and payments, and attach the temporary number in the
  notes. Two people check the re-entry of dispensing and payments against the registers.

Target: HospitalOS restored within 4 hours (restore from the last nightly backup takes minutes; the
backup frequency defines how much needs re-entry).
