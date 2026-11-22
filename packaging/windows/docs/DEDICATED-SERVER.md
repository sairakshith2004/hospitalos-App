# Dedicated Windows server — pilot configuration checklist

| # | Item | Done (initials, date) |
|---|---|---|
| 1 | Windows 11 Pro / Windows Server, fully updated; automatic updates scheduled outside clinic hours | |
| 2 | Used only for HospitalOS (no e-mail, browsing or other software on the server) | |
| 3 | Disk encryption (BitLocker) on; recovery key stored by management | |
| 4 | Local administrator accounts limited to named IT staff; strong passwords; screen lock 5 min | |
| 5 | UPS with orderly shutdown; BIOS set to power on after power loss | |
| 6 | Time synchronised (Windows Time) — audit and clinical times depend on it | |
| 7 | Fixed IP address; DNS name (optional) | |
| 8 | PostgreSQL 16/17 installed as a service, `listen_addresses = 'localhost'`, port not opened in the firewall. `health-check.bat` line "PostgreSQL not on the network" is `[ OK ]` | |
| 9 | `setup.bat --existing-postgres --mode server --host <IP> --tls-pfx <hospital certificate>` | |
| 10 | Certificate issued by the hospital's trusted CA (or the HospitalOS local CA installed on every client); expiry date recorded; renewal reminder 30 days before | |
| 11 | Windows Firewall: only TCP 8443 inbound from the hospital subnet | |
| 12 | Backup encryption key (created by server setup in `config\backup.key`) copied off-site; `BACKUP_COPY_DIR` set to a second drive/NAS | |
| 13 | Daily backup scheduled (`hosctl schedule-backup 02:00`) and copied off the server daily | |
| 14 | Restore drill done on a second machine and recorded | |
| 15 | HospitalOS start at boot (Task Scheduler: `run.bat --no-browser`, at startup); restart tested | |
| 16 | Anti-malware active; server not used for web browsing | |
| 17 | Session timeouts reviewed (Administration → Hospital settings) | |
| 18 | First Super Administrator created; demo accounts do not exist in production (enforced) | |
| 19 | Staging installed on a **separate** computer/PostgreSQL; never restored into production | |
| 20 | Internal DNS name created; not published to the internet; no port forwarding on the router | |
| 21 | Master data configured and verified (`MASTER-DATA-SETUP.md`); privacy notice published | |
| 22 | Incident contacts filled in (`INCIDENT-RESPONSE.md`) and fallback packs distributed | |
