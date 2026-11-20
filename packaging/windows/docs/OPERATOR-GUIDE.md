# HospitalOS operator guide (Windows)

For the IT person or administrator who installs and runs HospitalOS. Read `README-FIRST.txt` first.

> **Status.** Development candidate. The Windows scripts were written and tested on macOS (with the
> same logic) and have an automated Windows test that had not yet run when this package was built.
> Run the "First test" below on a spare Windows 11 PC before using it in a hospital. Use synthetic
> data only until the hospital's security, privacy, legal and clinical reviews are complete.

## 1. Folder layout

| Folder | Contents | Back up? |
|---|---|---|
| `app\server` | Compiled HospitalOS server, operations command (`ops\hosctl.js`), database migrations | No (comes with the package) |
| `app\web` | The browser application, served by the server | No |
| `runtime\node` | Node.js 24 (`node.exe`) | No |
| `runtime\pgsql` | PostgreSQL 17 binaries (you add them, see README-FIRST) | No |
| `config\hospitalos.env` | Settings and secrets, created once by setup | **Yes, separately and securely** |
| `data\pgdata` | The database cluster | Through `backup.bat` |
| `data\backups` | Verified backups | Copy off this computer |
| `data\certs` | Hospital certificate and server key | **Yes, securely** |
| `data\logs` | Server and PostgreSQL logs | Optional |

Paths may contain spaces (for example `C:\Hospital OS\`). Install on a local disk, not a network share.

## 2. Install

1. Extract the ZIP to a local folder, for example `C:\HospitalOS`.
2. Add PostgreSQL 17 binaries to `runtime\pgsql` (README-FIRST, "PostgreSQL").
3. Open Command Prompt **as Administrator** in that folder (needed once, for folder permissions,
   the firewall rule and the certificate).
4. Run `setup.bat` (demonstration) or `setup.bat --mode server --host <fixed LAN address>`.
   Optional: `--port 8443`, `--pg-port 5433`, `--names server-name,other-name` (extra names in the
   certificate), `--no-firewall`.

Setup is safe to run again: it never overwrites `config\hospitalos.env`, never recreates an existing
cluster, and only verifies an existing database.

What setup does: creates `config` and `data` (restricted to Administrators, SYSTEM and you); writes
`config\hospitalos.env` with random passwords and secrets; creates a PostgreSQL cluster that listens
on `127.0.0.1` only with scram-sha-256 passwords and data checksums; creates the database and two
roles (`hos_owner` for migrations, `hos_app` with least privilege for the server); applies
migrations and loads the reference data (roles, 88 permissions, departments). Server mode also
creates the hospital certificate and firewall rule and asks for the first Super Administrator
(you choose the password; there is no default password). Demo mode creates synthetic demo accounts
whose passwords are shown once.

## 3. First test (do this on a spare PC first)

1. `setup.bat`, then `run.bat`: the browser opens. Sign in with a demo account.
2. Register a synthetic patient, book or walk them in, and follow them through the doctor, pharmacy,
   laboratory and billing screens with the matching demo accounts.
3. `health-check.bat`: every line should say `[ OK ]` (the backup line warns until the first backup).
4. `backup.bat`: a backup is written and verified.
5. `stop.bat`, then `run.bat` again: your data is still there.
6. Restore drill: `runtime\node\node.exe app\server\ops\hosctl.js verify-restore` restores the newest
   backup into a temporary database, checks it and removes it.

## 4. Daily operation

- `run.bat` starts PostgreSQL, applies any pending database update (after taking a safety backup),
  rotates the log when it exceeds 20 MB (10 kept), starts the server, waits until it is ready and
  opens the browser. It refuses to start a second copy.
- `stop.bat` asks the server to stop gracefully (through a loopback-only control port with a fresh
  token per run), waits, then stops PostgreSQL with `pg_ctl stop -m fast`. Data is kept.
- `health-check.bat` checks the settings file, PostgreSQL, the database connection as `hos_app`, the
  application and readiness endpoints, the browser app, free disk space (> 2 GB) and the age of the
  newest backup (< 26 h).
- Logs: `data\logs\hospitalos.log` (server, redacted JSON), `server-console.log`, `postgresql.log`.

HospitalOS runs as a console application started by `run.bat`. It does not install a Windows
service. To start it automatically after a reboot, create a Task Scheduler task "At log on" or
"At startup" that runs `run.bat --no-browser` as the installing user.

## 5. Accounts and passwords

Commands below run from the HospitalOS folder; `hosctl` means
`runtime\node\node.exe app\server\ops\hosctl.js` (it loads the installation's settings).

- First Super Administrator: created by setup in server mode. If it was skipped:
  `hosctl create-admin` (refused while an active Super Admin exists).
- Staff accounts: created in the browser (Administration → Staff accounts) by HR or administrators,
  with a temporary password that must be changed at first sign-in.
- Forgotten password: an administrator runs `hosctl reset-password`, types the username and a new
  temporary password, and chooses whether a new password is required at next sign-in (recommended).
  All of that person's sessions end. Email reset codes need a hospital mail server, which this
  package does not configure.

## 6. Upgrades

1. `backup.bat`, then copy the backup off the computer.
2. `stop.bat`.
3. Replace `app\` and `runtime\node\` with the new package's versions. Keep `config\`, `data\` and
   `runtime\pgsql\`.
4. `run.bat`: pending database updates are applied after an automatic safety backup.

## 7. Security notes

- Production (server mode) refuses to start on a network address without HTTPS, refuses demo
  accounts, and uses the `hospitalos_prod` database only.
- PostgreSQL never listens on the network. Client PCs need only HTTPS to port 8443.
- Browser sessions: the sign-in cookie is HttpOnly and SameSite=Strict, and only works from the
  HospitalOS page itself. Sessions end after inactivity (default 30 minutes) and after 12 hours.
- Keep Windows updated, use a screen lock on every workstation, and restrict who can sign in to the
  server computer.
