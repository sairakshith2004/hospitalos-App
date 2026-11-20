# Backups and restore

A backup is only useful if it can be restored. HospitalOS verifies every backup and includes a
restore drill. Keep copies **off the server computer** (another building or an encrypted external
drive kept safe), because a disk failure, theft or ransomware takes the server and its local
backups together.

## Making backups

- `backup.bat` — creates `data\backups\hospitalos_<db>_<UTC time>.dump` (PostgreSQL custom format)
  with a `.sha256` file, then verifies the checksum and that every table is readable. Old backups
  beyond `BACKUP_RETENTION` (default 14, in `config\hospitalos.env`) are removed — only files that
  HospitalOS created.
- Scheduled daily backup (Task Scheduler, runs `backup.bat --scheduled` as you):
  `runtime\node\node.exe app\server\ops\hosctl.js schedule-backup 02:00`
- Destination: set `BACKUP_DIR` in `config\hospitalos.env` (for example a second internal disk).

## Encryption (recommended in server mode)

1. `runtime\node\node.exe app\server\ops\hosctl.js backup-key` creates `config\backup.key`.
2. Set `BACKUP_ENCRYPTION_KEY_FILE=` to that full path in `config\hospitalos.env`.
3. Store a copy of the key **separately** from the backups (sealed envelope in a safe, or the
   hospital's password vault). Without the key, encrypted backups cannot be restored by anyone.

Encrypted backups use AES-256-GCM and end in `.dump.enc`. The key is never overwritten.

## Checking a backup

- `hosctl.js verify-backup <file>` — checksum and readability.
- `hosctl.js verify-restore [file]` — **restore drill**: restores into a temporary database, checks
  migrations, patients, users and audit records, then removes the temporary database. Do this at
  least monthly and after every upgrade, and keep a note of the result.

## Restoring

1. Tell all users to stop; run `stop.bat`.
2. `restore.bat "data\backups\<file>"` and type the database name when asked.
3. HospitalOS first takes a **safety backup** of the current data and keeps the current database
   under a new name (`<db>_pre_restore_<time>`); nothing is overwritten silently.
4. `run.bat`, sign in and check recent records. When satisfied, the old database can later be
   removed by a database administrator; until then it uses disk space.

## Disaster recovery on a new computer

1. Install the same HospitalOS version on the new computer (setup), but do not start using it.
2. Copy the backup file (and the backup key if encrypted) to it.
3. `restore.bat <file>`; then `run.bat`. Reinstall the certificate on clients if the address changed.

Practise this once on a spare computer before go-live (it is a hospital requirement in the
architecture: "tested recovery on a second machine").
