# Clinical acceptance testing (UAT)

Performed by **authorized hospital staff** on the pilot server with **synthetic patients only**
(names such as "Uat Test-01"). The developers do not perform or sign these tests. Record pass/fail,
the tester's initials and the date; attach screenshots for failures.

| # | Area (role) | Test | Expected | Pass/Fail | Tester / date |
|---|---|---|---|---|---|
| 1 | Registration (Reception) | Register a new patient | MRN assigned; details shown correctly | | |
| 2 | Identity | Register the same person again (same phone and date of birth) | Duplicate warning lists the existing MRN; nothing saved until confirmed | | |
| 3 | Identity | Search by name, phone and MRN | The right patient is found each time | | |
| 4 | Appointments (Reception) | Book, reschedule, cancel with reason, check in | Status and queue correct; reasons recorded | | |
| 5 | Consultation (Doctor) | Notes, diagnosis, complete, addendum | Attributed to the doctor with time; completed notes cannot be edited, only added to | | |
| 6 | Prescription (Doctor) | Prescribe for a patient with a recorded allergy | Allergy warning; acknowledgement required | | |
| 7 | Nursing (Nurse) | Record vitals; out-of-range value | Saved with nurse name/time; invalid values refused | | |
| 8 | Pharmacy (Pharmacist) | Dispense full and partial quantities | Earliest-expiry batch used; stock reduced exactly; expired stock never used | | |
| 9 | Laboratory (Lab technician) | Collect with barcode, enter results; second technician verifies | Same person cannot verify own results; doctor sees verified result only | | |
| 10 | Billing (Reception/Finance) | Issue invoice, take payment, print receipt | Totals match services; receipt number sequential; balance correct | | |
| 11 | Billing (Finance) | Discount and refund requests | Require approval by a different person | | |
| 12 | Follow-up | Doctor recommends; reception books | Appears in follow-ups; booked appointment linked | | |
| 13 | Access control | Each role signs in | Only that role's screens; other screens refused | | |
| 14 | Access control | Doctor B opens Doctor A's patient (no appointment) | Refused | | |
| 15 | Audit | Administrator opens patient → Access history | Every view/change above listed with person and time | | |
| 16 | Sessions | Leave a workstation idle 30 min | Signed out; must sign in again | | |
| 17 | Recovery | IT restores last night's backup on a second machine | Records from steps 1–12 present | | |

**Sign-off** (all rows passed, or failures accepted in writing with a plan):

| Role | Name | Signature | Date |
|---|---|---|---|
| Medical superintendent / clinical lead | | | |
| Nursing lead | | | |
| Pharmacy lead | | | |
| Laboratory lead | | | |
| Finance lead | | | |
| IT lead | | | |
