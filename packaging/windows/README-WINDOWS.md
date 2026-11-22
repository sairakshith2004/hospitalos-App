# HospitalOS for Windows — installation and operation

HospitalOS runs on **one Windows computer** (the server). Staff use **Edge or Chrome** on that
computer or on other hospital PCs. All data is in **one PostgreSQL database** on the server; other
PCs never connect to the database, only to the HospitalOS web page.

> **Status — please read.** This is a client-demonstration build (development candidate
> `0.3.0-rc.1`). Its scripts passed an automated end-to-end test on **Windows Server 2025** (setup,
> start, health check, backup, restore, stop, restart — 26/26). Not yet tested on Windows: Windows
> 11, an installed PostgreSQL service, server mode (HTTPS, firewall) and other PCs on a real LAN. Try
> it on a spare PC first. Use made-up (synthetic) data only.

## 1. Prerequisites

| Item                                                    | Notes                                                                                                                                                                                                      |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows 11 or 10, 64-bit                                | Administrator rights for the first setup                                                                                                                                                                   |
| **PostgreSQL 16 or 17, installed as a Windows service** | Install from the official PostgreSQL download page (EDB installer). Remember the password you set for the `postgres` user. Default port 5432. The installer creates the service `postgresql-x64-<version>` |
| Node.js 24                                              | Included in this ZIP (`runtime\node\node.exe`)                                                                                                                                                             |
| Free disk space                                         | 2 GB or more                                                                                                                                                                                               |

HospitalOS adds **its own database** (`hospitalos_demo` or `hospitalos_prod`) and two login roles
(`hos_owner`, `hos_app`) to your PostgreSQL. It never drops, recreates or changes any other database,
and it never starts or stops your PostgreSQL service.

Keep PostgreSQL closed to the network: its default `listen_addresses` is `localhost`, which is
correct. Do not open port 5432 in the firewall.

## 2. Install (first time)

1. Extract the ZIP to a local folder, for example `C:\HospitalOS` (paths with spaces are fine).
2. Open **Command Prompt as Administrator** in that folder (Shift + right-click → "Open in Terminal",
   or `cd /d C:\HospitalOS`).
3. Run setup:

   **Demonstration on one computer (synthetic data):**

   ```
   setup.bat --existing-postgres
   ```

   **Hospital server for several computers (HTTPS):**

   ```
   setup.bat --existing-postgres --mode server --host 192.168.1.20
   ```

   Options: `--pg-port 5432` (if your PostgreSQL uses another port), `--pg-bin "C:\Program Files\PostgreSQL\17\bin"`
   (found automatically when PostgreSQL is in Program Files), `--port 8080` (HospitalOS web port).

4. Setup asks for the **`postgres` password** (typed, not shown). It is used once to create the
   HospitalOS database and roles, and is kept in `config\hospitalos.env` (readable only by
   Administrators) for restore operations.
5. What happens next:
   - **Demo mode** prints the **demo account passwords once** — write them down (see
     `DEMO-LOGINS.md`). They are random; there are no default passwords.
   - **Server mode** asks for the **official hospital name**, creates the hospital certificate (HTTPS)
     or installs yours (`--tls-pfx`), a firewall rule for the local network, the **backup encryption
     key** (`config\backup.key` — store a copy off the server immediately), and asks you to create
     the **first Super Administrator** with your own password.

Setup can be run again safely: it keeps the existing settings and database and only verifies them.

### Staging and production are separate computers

Staging (training, synthetic data) runs on a **separate computer with its own PostgreSQL** in demo
mode. Production runs on the dedicated server in server mode. Setup refuses to put a second
HospitalOS on a PostgreSQL that already has one, and restore refuses backups from another database.
Configure the new hospital's master data with `docs\MASTER-DATA-SETUP.md`.

### Pilot (real hospital) server

Real patient data is **not permitted** until every item in `docs\GO-NO-GO.md` is met. For a
dedicated pilot server, follow `docs\DEDICATED-SERVER.md` and use a certificate issued by the
hospital's trusted CA:

```
setup.bat --existing-postgres --mode server --host 192.168.1.20 --tls-pfx D:\certs\hospitalos.pfx
```

HospitalOS checks the certificate before using it (passphrase, validity dates, that it names the
server's address). To replace it later: `runtime\node\node.exe app\server\ops\hosctl.js import-certificate <file.pfx>`
(the previous certificate is kept as a backup).

## 3. Start, stop, check

| Script             | What it does                                                                                                                                                                                                                                                                 |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `run.bat`          | Checks Windows and the bundled runtime, validates the settings, **checks that PostgreSQL answers**, takes a safety backup and applies database updates if any are pending, starts HospitalOS, waits until it is ready, and opens the browser. Refuses to start a second copy |
| `stop.bat`         | Stops only the HospitalOS server (graceful stop through a private local control port). Your PostgreSQL service and all data are left running and untouched                                                                                                                   |
| `health-check.bat` | Checks settings, database connection, the application and API, the web app, free disk space and the age of the last backup                                                                                                                                                   |
| `backup.bat`       | Makes a verified backup in `data\backups` (needs the PostgreSQL `bin` folder; see §6)                                                                                                                                                                                        |
| `restore.bat`      | Restores a backup after you stop HospitalOS and type the database name to confirm. Takes a safety backup first and keeps the old database                                                                                                                                    |

Demo mode opens `http://localhost:8080`. Server mode: `https://<server IP>:8443`.

Logs: `data\logs\hospitalos.log` and `data\logs\server-console.log`.

## 4. Administrator provisioning

- Server mode: the first Super Administrator is created during setup (you choose the password,
  12+ characters). If it was skipped: `runtime\node\node.exe app\server\ops\hosctl.js create-admin`.
- Then sign in and create staff accounts under **Administration → Staff accounts**, give each a
  temporary password and the right role(s). Staff must choose their own password at first sign-in.
- Forgotten password: `runtime\node\node.exe app\server\ops\hosctl.js reset-password`.
- Production refuses demo accounts. Demo accounts exist only in the demonstration database.

## 5. Other hospital computers (server mode)

1. Copy `data\certs\HospitalOS-Local-CA.cer` (only this file) to each PC and install it into
   "Trusted Root Certification Authorities" (`certutil -addstore -f Root HospitalOS-Local-CA.cer`
   in an Administrator prompt).
2. Open `https://<server IP>:8443` in Edge or Chrome.

Details: `docs\MULTI-COMPUTER-SETUP.md`.

## 6. Backups

`backup.bat` uses PostgreSQL's `pg_dump` from the folder in `PG_BIN` (setup fills it in when
PostgreSQL is in Program Files). In server mode backups are **encrypted** (AES-256-GCM) with
`config\backup.key`. Set `BACKUP_COPY_DIR` in `config\hospitalos.env` to a **second destination**
(another drive or a NAS share): every backup is copied there and verified again. Retention:
`BACKUP_RETENTION` (default 14) in both places. Restore drill:
`runtime\node\node.exe app\server\ops\hosctl.js verify-restore`. See `docs\BACKUP-AND-RESTORE.md`.
Backups were demonstrated on macOS only.

## 7. Pilot procedures (in `docs\`)

| Document                         | Purpose                                                                             |
| -------------------------------- | ----------------------------------------------------------------------------------- |
| `CERTIFICATE-REQUIREMENTS.md`    | Exactly what HTTPS certificate IT must issue, and how to install it                 |
| `GO-NO-GO.md`                    | Conditions for real patient data, and the current decision (**NO-GO**)              |
| `DEDICATED-SERVER.md`            | Server configuration checklist                                                      |
| `DATA-MIGRATION.md`              | Read-only patient-export check (`hosctl migration-check`), review and authorization |
| `CLINICAL-ACCEPTANCE-TESTING.md` | UAT script and sign-off for hospital staff                                          |
| `INCIDENT-RESPONSE.md`           | What to do in a security or availability incident                                   |
| `ROLLBACK-AND-FALLBACK.md`       | Rollback and the paper fallback                                                     |

## 8. Troubleshooting

| Message                                          | Fix                                                                                                                                             |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `cannot connect to PostgreSQL at 127.0.0.1:5432` | Start the PostgreSQL service: Win+R → `services.msc` → `postgresql-x64-…` → Start. Wrong port? Re-run setup with `--pg-port` on a fresh install |
| `PostgreSQL … refused the password`              | The `postgres` password typed at setup was wrong (setup stops before writing settings)                                                          |
| `The bundled Node.js runtime is missing`         | Extract the whole ZIP again                                                                                                                     |
| `HospitalOS is not set up yet`                   | Run `setup.bat --existing-postgres` first                                                                                                       |
| `already running`                                | Open the address shown, or `stop.bat` first                                                                                                     |
| Browser certificate warning (server mode)        | Install `HospitalOS-Local-CA.cer` on that PC                                                                                                    |
| `pg_dump` not found during backup                | Set `PG_BIN=C:\Program Files\PostgreSQL\17\bin` in `config\hospitalos.env`                                                                      |

More: `docs\TROUBLESHOOTING.md`. When asking for help, send log lines and the time — never
`config\hospitalos.env`.
