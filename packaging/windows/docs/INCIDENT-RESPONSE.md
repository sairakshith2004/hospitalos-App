# Incident response — HospitalOS pilot

Fill in the contacts **before go-live** and print this page for the server room.

| Role | Name | Phone (24 h) |
|---|---|---|
| Incident lead (hospital IT) | | |
| Hospital management on call | | |
| Data protection / privacy officer | | |
| Clinical lead (medical superintendent) | | |
| HospitalOS technical support | | |

## 1. What counts as an incident

- Suspected unauthorised access to patient or financial data (wrong person seeing a record, shared
  passwords, a stolen or lost server/backup drive, unknown accounts, unexplained audit entries).
- HospitalOS or its database unavailable during working hours.
- Wrong or missing clinical, laboratory, pharmacy or billing data.
- Ransomware or malware on the server or any workstation.
- A certificate warning appearing on workstations that previously worked.

## 2. First 15 minutes

1. **Patient safety first.** If clinical work is affected, switch to the manual fallback
   (`ROLLBACK-AND-FALLBACK.md` §3) and tell the clinical lead.
2. **Do not delete anything.** Do not reinstall, wipe or "clean up" — evidence and data must be kept.
3. Note the time, who reported it, and what was seen (screenshots are useful).
4. Call the incident lead.

## 3. Contain

| Situation | Action |
|---|---|
| A staff account may be misused | Administration → Staff accounts → **Disable** (ends all its sessions immediately). Reset the password with `hosctl reset-password` |
| Many accounts may be affected | `stop.bat` to stop HospitalOS for everyone; manual fallback |
| Server may be compromised (malware, unknown software) | Disconnect the server's network cable (do not shut it down if forensics may be needed); manual fallback; call IT security |
| Backup drive lost/stolen | Encrypted backups (`BACKUP_ENCRYPTION_KEY_FILE`) are unreadable without the key; unencrypted ones are a data breach — inform the privacy officer |
| Certificate warnings on clients | Do not let users click through. Check the server certificate (`docs\MULTI-COMPUTER-SETUP.md`); possible interception |

## 4. Investigate

- **Audit log** (Administration → Audit log): filter by date, action (`auth.` for sign-ins,
  `patient.` / `encounter.` for record access), record type. Every read of a clinical record and
  every change is recorded with the staff member, time and network address.
- **Patient access history** (patient → Access history): everyone who opened that record.
- **Logs**: `data\logs\hospitalos.log` (no passwords, tokens or patient search terms are logged).
- Export what you look at (screenshots / copies) and store it securely with the incident record.

## 5. Recover

- Data damage: stop HospitalOS and restore the last good backup (`docs\BACKUP-AND-RESTORE.md`). The
  current database is kept automatically; entries made since the backup must be re-entered from the
  paper fallback records.
- After a compromise: rebuild the server from clean media, restore from a backup taken **before**
  the incident, issue new certificates and new passwords for all staff.

## 6. Notify and learn

- The privacy officer decides on notifying patients and authorities under applicable law (in India
  the Digital Personal Data Protection Act, 2023 and CERT-In directions — timelines can be as short
  as 6 hours for certain cyber incidents; confirm with legal counsel before go-live).
- Write a short report: timeline, cause, data affected, actions, improvements. Review within 7 days.
