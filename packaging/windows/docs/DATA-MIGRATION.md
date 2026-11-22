# Data migration plan (patient records)

> **Not needed for a new hospital with no legacy records.** Patients are registered at reception as
> they arrive. Keep this procedure for a future import (for example from a partner clinic).

**No real patient data may be loaded until the hospital authorizes it in writing** (form at the
end). Until then: synthetic data only.

## 1. Scope of what HospitalOS can check today

| Data | Status |
|---|---|
| Patient demographics (record number, names, date of birth, sex, phone, email, address, blood group) | **Validation and reconciliation available** (`hosctl migration-check`). Import is **not** built: it will be a separate, reviewed step after authorization |
| Allergies | Not supported in this release — re-record at first visit |
| Clinical history (past visits, notes, diagnoses, results) | Not supported. Keep the old system or paper records available read-only for reference |
| Financial history (old invoices, balances) | Not supported. Carry open balances by an agreed manual process |

## 2. Steps

1. **Export** patient demographics from the source system to CSV (UTF-8). Keep the original export
   unchanged and stored securely: it is the source of truth for reconciliation.
2. **Map** the source columns: copy `migration-mapping.example.json`, set the column names, the date
   format and the sex codes used by the source.
3. **Check** (read-only, on the pilot server or a staging copy):
   `runtime\node\node.exe app\server\ops\hosctl.js migration-check export.csv mapping.json`
   It writes `data\migration\<time>\reconciliation.md` and `rows.csv`. Nothing is imported.
4. **Review** with the medical records department:
   - every *rejected* row (invalid date, phone, sex code, empty or reused record number): correct in
     the source system and export again;
   - every *needs review* row (possible duplicate inside the file or with a patient already in
     HospitalOS): decide same person / different people and record the decision;
   - confirm `ready + review + rejected = rows in source`.
5. **Repeat** 1–4 until the hospital accepts the report.
6. **Authorize** (below). Only then may the import step be built and run, on a fresh backup, with the
   rollback in `ROLLBACK-AND-FALLBACK.md` rehearsed first.

## 3. Rules the check applies

- The same validation as live registration (names, date of birth not in the future or > 120 years,
  sex, 7–15 digit phone after removing spaces and an optional country code, email, blood group).
- Duplicates: same phone and date of birth, or similar name and same date of birth — inside the file
  and against HospitalOS (the rule registration uses). Patients are never merged automatically.
- Source record numbers must be unique. HospitalOS assigns its own MRN at import; the source number
  is kept as a cross-reference.

## 4. Authorization (sign before any import)

| | Name | Signature | Date |
|---|---|---|---|
| Reconciliation report reviewed (medical records) | | | |
| Privacy / data protection approval | | | |
| Hospital management approval | | | |
| Pre-import backup verified and restore rehearsed (IT) | | | |
