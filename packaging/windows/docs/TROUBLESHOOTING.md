# Troubleshooting

| Symptom | What to check |
|---|---|
| `The bundled Node.js runtime is missing` | Put `node.exe` (Node.js 24, Windows x64) in `runtime\node\` |
| `PostgreSQL binaries not found` | Extract the PostgreSQL 17 binaries so `runtime\pgsql\bin\pg_ctl.exe` exists |
| `HospitalOS is not set up yet` | Run `setup.bat` first |
| `PostgreSQL did not start` | `data\logs\postgresql.log`. Port 5433 used by another program? Change `PG_PORT` (and the port in both database URLs) in `config\hospitalos.env`, or stop the other program |
| `the server did not become ready within 60 seconds` | `data\logs\server-console.log` and `hospitalos.log`. Typical: a setting is invalid (the first lines say which), or the database is not running |
| `already running` | HospitalOS is already started; open the address shown, or run `stop.bat` first |
| Browser shows a certificate warning | The client has not installed `HospitalOS-Local-CA.cer`, or you used an address not in the certificate (`--names`) |
| Other computers cannot connect | Firewall rule present and network profile Private/Domain? Same subnet? `Test-NetConnection <server> -Port 8443` |
| "Your session ended" | Inactivity timeout (default 30 min) or maximum session (12 h). Sign in again |
| Account locked | Too many wrong passwords; wait 15 minutes or ask an administrator |
| `restore cancelled` | You must type the exact database name (shown in the prompt) |
| `checksum mismatch` | The backup file was changed or is incomplete. Use another backup |
| Disk space warning | Free space below 2 GB. Move old backups off the computer; check `data\logs` |

Logs never contain passwords, tokens or patient search terms. When asking for help, send the time
of the problem and the relevant lines of `data\logs\hospitalos.log` — never `config\hospitalos.env`.
