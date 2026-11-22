#!/bin/bash
# Integration test of the HospitalOS operations command (hosctl) on macOS/Linux, against a
# throwaway PostgreSQL 17.11 container (pinned image, own name and port, no volume, removed at
# the end). It never touches the project's development database or any other container.
#
# What it proves: setup (existing-PostgreSQL mode), provisioning, migrations, seeding, start with
# duplicate-instance protection, health checks, backup + checksum + verification, encrypted
# backups, tamper detection, restore verification in an isolated database, a real restore that
# keeps the previous database, and graceful stop.
#
# What it cannot prove: Windows itself, initdb/pg_ctl cluster management and the bundled runtimes.
# pg_dump/pg_restore run from the same pinned PostgreSQL image through small shims.
#
# Usage: scripts/ops-integration-test.sh   (needs Docker, and `npm run build` first)
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/hos-ops-test.XXXXXX")"
ROOT="$WORK/Hospital OS install"   # a path with a space, on purpose
NAME="hospitalos-mobile-opstest"
PORT=5499
APP_PORT=8180
IMAGE='postgres:17.11-bookworm@sha256:665dc7b37ac52a17e298511414c21d23ffa4e6a6ef6225b3e5d59c7afb35e994'
SUPER_PW="$(node -e 'console.log(require("crypto").randomBytes(24).toString("base64url"))')"
pass=0; failn=0
ok() { pass=$((pass + 1)); printf '  PASS  %s\n' "$1"; }
bad() { failn=$((failn + 1)); printf '  FAIL  %s\n' "$1"; }
# Output of a command that is expected to fail (pipefail would hide a matching grep otherwise).
out_of() { "$@" 2>&1 || true; }
expect() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (wanted $2, got $3)"; fi; }

cleanup() {
  HOS_HOME="$ROOT" HOS_PG_BIN="$WORK/shims" node "$ROOT/app/server/ops/hosctl.js" stop > /dev/null 2>&1 || true
  docker rm -f "$NAME" > /dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

[ -f "$REPO/apps/api/dist/ops/hosctl.js" ] || { echo "run npm run build first"; exit 2; }

echo "== throwaway PostgreSQL 17.11 on 127.0.0.1:$PORT"
docker run -d --rm --name "$NAME" -p "127.0.0.1:$PORT:5432" -e POSTGRES_USER=hos_super \
  -e POSTGRES_PASSWORD="$SUPER_PW" -e POSTGRES_DB=postgres "$IMAGE" > /dev/null
for _ in $(seq 1 60); do docker exec "$NAME" pg_isready -U hos_super -d postgres > /dev/null 2>&1 && break; sleep 1; done
sleep 2

echo "== install layout (path contains a space)"
mkdir -p "$ROOT/app" "$WORK/shims"
cp -R "$REPO/apps/api/dist" "$ROOT/app/server"
cp -R "$REPO/apps/web/dist" "$ROOT/app/web"

# pg_dump / pg_restore shims: same PostgreSQL 17.11 binaries, run inside the container.
cat > "$WORK/shims/pg_dump" <<SHIM
#!/bin/bash
set -euo pipefail
for a in "\$@"; do case "\$a" in --file=*) out="\${a#--file=}";; --dbname=*) url="\${a#--dbname=}";; esac; done
user=\$(node -e 'const u=new URL(process.argv[1]);console.log(decodeURIComponent(u.username))' "\$url")
db=\$(node -e 'const u=new URL(process.argv[1]);console.log(u.pathname.slice(1))' "\$url")
pw=\$(cut -d: -f5- "\$PGPASSFILE")
docker exec -e PGPASSWORD="\$pw" $NAME pg_dump --format=custom --compress=6 -h 127.0.0.1 -U "\$user" -d "\$db" > "\$out"
SHIM
cat > "$WORK/shims/pg_restore" <<SHIM
#!/bin/bash
set -euo pipefail
if [ "\$1" = "--list" ]; then docker exec -i $NAME pg_restore --list < "\$2"; exit; fi
for a in "\$@"; do case "\$a" in --dbname=*) url="\${a#--dbname=}";; -*) ;; *) file="\$a";; esac; done
user=\$(node -e 'const u=new URL(process.argv[1]);console.log(decodeURIComponent(u.username))' "\$url")
db=\$(node -e 'const u=new URL(process.argv[1]);console.log(u.pathname.slice(1))' "\$url")
pw=\$(cut -d: -f5- "\$PGPASSFILE")
docker exec -i -e PGPASSWORD="\$pw" $NAME pg_restore --exit-on-error --no-owner -h 127.0.0.1 -U "\$user" -d "\$db" < "\$file"
SHIM
chmod +x "$WORK/shims/"*

# Only HOS_HOME is exported: setup records the PostgreSQL tools folder (--pg-bin) as PG_BIN, and
# every later command must find pg_dump/pg_restore from the saved settings alone.
export HOS_HOME="$ROOT"
H() { node "$ROOT/app/server/ops/hosctl.js" "$@"; }
CONF="$ROOT/config/hospitalos.env"
owner_sql() { docker exec -e PGPASSWORD="$(grep '^HOS_OWNER_PASSWORD=' "$CONF" | cut -d= -f2-)" "$NAME" psql -tA -h 127.0.0.1 -U hos_owner -d "$1" -c "$2"; }

echo "== setup (demo mode, existing PostgreSQL)"
HOS_PG_SUPERUSER_URL="postgres://hos_super:${SUPER_PW}@127.0.0.1:$PORT/postgres" H setup --mode demo --existing-postgres --port "$APP_PORT" --pg-bin "$WORK/shims" > "$WORK/setup.log" 2>&1 && ok "setup completed" || { bad "setup"; cat "$WORK/setup.log"; }
grep -q 'Database hospitalos_demo: created' "$WORK/setup.log" && ok "database provisioned" || bad "database provisioned"
expect "settings file is owner-only" "600" "$(stat -f '%Lp' "$CONF" 2>/dev/null || stat -c '%a' "$CONF")"
expect "demo accounts created" "11" "$(owner_sql hospitalos_demo 'select count(*) from users where is_demo')"
cp "$CONF" "$WORK/conf-before"
HOS_PG_SUPERUSER_URL="postgres://hos_super:${SUPER_PW}@127.0.0.1:$PORT/postgres" H setup --mode demo --existing-postgres > "$WORK/setup2.log" 2>&1 && ok "setup is re-runnable" || { bad "setup re-run"; cat "$WORK/setup2.log"; }
cmp -s "$CONF" "$WORK/conf-before" && ok "existing settings never overwritten" || bad "settings changed on re-run"
grep -q 'hospitalos_demo: verified' "$WORK/setup2.log" && ok "re-run only verifies the database" || bad "re-run verification"

grep -q "^PG_BIN=$WORK/shims" "$CONF" && ok "PostgreSQL tools folder recorded in the settings" || bad "PG_BIN recorded"
grep -q '^PG_MANAGED=false' "$CONF" && ok "installed PostgreSQL is not managed (never started/stopped by HospitalOS)" || bad "PG_MANAGED"

echo "== a second installation on the same PostgreSQL is refused before anything is written"
ROOT2="$WORK/Second install"
mkdir -p "$ROOT2/app" && cp -R "$REPO/apps/api/dist" "$ROOT2/app/server"
dbs_before="$(docker exec -e PGPASSWORD="$SUPER_PW" "$NAME" psql -tA -h 127.0.0.1 -U hos_super -d postgres -c 'select count(*) from pg_database')"
out_of env HOS_HOME="$ROOT2" HOS_PG_SUPERUSER_URL="postgres://hos_super:${SUPER_PW}@127.0.0.1:$PORT/postgres" node "$ROOT2/app/server/ops/hosctl.js" setup --mode demo --existing-postgres --pg-bin "$WORK/shims" > "$WORK/second.log"
grep -q 'already holds another HospitalOS installation' "$WORK/second.log" && ok "second installation refused with guidance" || { bad "second installation guard"; cat "$WORK/second.log"; }
[ ! -e "$ROOT2/config/hospitalos.env" ] && ok "no settings written by the refused setup" || bad "settings written"
expect "no database created" "$dbs_before" "$(docker exec -e PGPASSWORD="$SUPER_PW" "$NAME" psql -tA -h 127.0.0.1 -U hos_super -d postgres -c 'select count(*) from pg_database')"

echo "== PostgreSQL service down: clear message, nothing changed"
docker pause "$NAME" > /dev/null   # (stop would remove the --rm container)
out_of H start --no-browser > "$WORK/down.log"
grep -q 'cannot connect to PostgreSQL' "$WORK/down.log" && ok "start explains that the PostgreSQL service is not running" || { bad "service-down message"; cat "$WORK/down.log"; }
docker unpause "$NAME" > /dev/null
for _ in $(seq 1 60); do docker exec "$NAME" pg_isready -U hos_super -d postgres > /dev/null 2>&1 && break; sleep 1; done
sleep 1

echo "== start, duplicate start, health"
H start --no-browser > "$WORK/start.log" 2>&1 && ok "start" || { bad "start"; cat "$WORK/start.log"; }
H start --no-browser 2>&1 | grep -q 'already running' && ok "second start refused (no duplicate instance)" || bad "duplicate start"
expect "one server process listening" "1" "$(lsof -nP -iTCP:$APP_PORT -sTCP:LISTEN | awk 'NR>1' | wc -l | tr -d ' ')"
H health > "$WORK/health.log" 2>&1 && ok "health check passes" || { bad "health"; cat "$WORK/health.log"; }
expect "web app served" "200" "$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$APP_PORT/")"

grep -q 'PostgreSQL not on the network' "$WORK/health.log" && ok "health check reports PostgreSQL network exposure" || bad "exposure check line"

echo "== migration check (validation only)"
printf 'HOSP_NO,FIRST,LAST,DOB,GENDER,MOBILE\nS-1,Synth,Migrant,05/03/1980,F,9811122233\nS-2,Synth,Broken,31/02/1980,M,9811122234\n' > "$WORK/export.csv"
printf '{"fields":{"sourceRecordNo":"HOSP_NO","firstName":"FIRST","lastName":"LAST","dob":"DOB","sex":"GENDER","phone":"MOBILE"},"dobFormat":"DD/MM/YYYY","sexValues":{"M":"male","F":"female"}}' > "$WORK/mapping.json"
before_patients="$(owner_sql hospitalos_demo 'select count(*) from patients')"
H migration-check "$WORK/export.csv" "$WORK/mapping.json" > "$WORK/mig.log" 2>&1 && ok "migration-check ran" || { bad "migration-check"; cat "$WORK/mig.log"; }
grep -q '1 ready, 0 need review, 1 rejected' "$WORK/mig.log" && ok "rows classified (1 ready, 1 rejected)" || { bad "classification"; cat "$WORK/mig.log"; }
ls "$ROOT"/data/migration/*/reconciliation.md > /dev/null 2>&1 && ok "reconciliation report written" || bad "report"
expect "nothing imported" "$before_patients" "$(owner_sql hospitalos_demo 'select count(*) from patients')"

echo "== backup, verification, tamper detection"
H backup > "$WORK/backup.log" 2>&1 && ok "backup created and verified" || { bad "backup"; cat "$WORK/backup.log"; }
B1="$(ls "$ROOT/data/backups/"*.dump | head -1)"
[ -f "$B1.sha256" ] && ok "checksum sidecar written" || bad "sidecar"
H verify-backup "$B1" > /dev/null 2>&1 && ok "verify-backup passes" || bad "verify-backup"
cp "$B1" "$WORK/tampered_copy"; printf 'X' | dd of="$B1" bs=1 seek=200 conv=notrunc 2> /dev/null
out_of H verify-backup "$B1" | grep -q 'checksum mismatch' && ok "altered backup detected" || bad "tamper detection"
cp "$WORK/tampered_copy" "$B1"
H verify-restore "$B1" > "$WORK/vr.log" 2>&1 && ok "restore test into an isolated database" || { bad "verify-restore"; cat "$WORK/vr.log"; }
expect "isolated restore database removed" "0" "$(owner_sql hospitalos_demo "select count(*) from pg_database where datname like 'hospitalos_restorecheck_%'")"

echo "== second backup destination"
sed -i.bak "s|^BACKUP_COPY_DIR=.*|BACKUP_COPY_DIR=$WORK/second drive|" "$CONF" && rm -f "$CONF.bak"
H backup > "$WORK/backup-copy.log" 2>&1 && ok "backup with a second destination" || { bad "backup copy"; cat "$WORK/backup-copy.log"; }
grep -q 'Copied and verified at the second destination' "$WORK/backup-copy.log" && ok "copy verified at the second destination" || bad "copy verification"
ls "$WORK/second drive/"*.dump.sha256 > /dev/null 2>&1 && ok "checksum copied too" || bad "copy checksum"
sed -i.bak "s|^BACKUP_COPY_DIR=.*|BACKUP_COPY_DIR=|" "$CONF" && rm -f "$CONF.bak"

echo "== a backup from another database is refused (staging and production never mix)"
H stop > /dev/null 2>&1
docker exec -e PGPASSWORD="$SUPER_PW" "$NAME" psql -q -h 127.0.0.1 -U hos_super -d postgres -c "select pg_terminate_backend(pid) from pg_stat_activity where datname = 'hospitalos_demo' and pid <> pg_backend_pid()" -c "create database hospitalos_staging template hospitalos_demo" > /dev/null
FAKE="$ROOT/data/backups/hospitalos_demo_20990101T000000Z_renamed.dump"
docker exec -e PGPASSWORD="$SUPER_PW" "$NAME" pg_dump --format=custom -h 127.0.0.1 -U hos_super -d hospitalos_staging > "$FAKE"
(cd "$ROOT/data/backups" && shasum -a 256 "$(basename "$FAKE")" > "$(basename "$FAKE").sha256")
out_of H restore "$FAKE" --confirm hospitalos_demo > "$WORK/cross.log"
grep -q 'taken from hospitalos_staging' "$WORK/cross.log" && ok "cross-database restore refused (source read from inside the backup)" || { bad "cross-database guard"; cat "$WORK/cross.log"; }
rm -f "$FAKE" "$FAKE.sha256"
H start --no-browser > /dev/null 2>&1 || true

echo "== encrypted backups"
H backup-key > /dev/null 2>&1 && ok "backup key created"
out_of H backup-key | grep -q 'already exists' && ok "existing key never replaced" || bad "key overwrite guard"
sed -i.bak "s|^BACKUP_ENCRYPTION_KEY_FILE=.*|BACKUP_ENCRYPTION_KEY_FILE=$ROOT/config/backup.key|" "$CONF" && rm -f "$CONF.bak"
H backup > "$WORK/backup-enc.log" 2>&1 && ok "encrypted backup created and verified" || { bad "encrypted backup"; cat "$WORK/backup-enc.log"; }
B2="$(ls -t "$ROOT/data/backups/"*.dump.enc | head -1)"
head -c 7 "$B2" | grep -q 'HOSBK1' && ok "stored only in encrypted form" || bad "encryption header"
H verify-restore "$B2" > /dev/null 2>&1 && ok "encrypted backup restores" || bad "encrypted restore"

echo "== real restore: data written after the backup disappears, previous database kept"
H stop > /dev/null 2>&1
out_of H restore "$B2" --confirm wrong-name | grep -q 'cancelled' && ok "restore refuses without the right confirmation" || bad "restore confirmation"
owner_sql hospitalos_demo "update hospital_settings set name = 'AFTER-BACKUP-MARKER'" > /dev/null
H restore "$B2" --confirm hospitalos_demo > "$WORK/restore.log" 2>&1 && ok "restore completed" || { bad "restore"; cat "$WORK/restore.log"; }
expect "restored data matches the backup" "0" "$(owner_sql hospitalos_demo "select count(*) from hospital_settings where name = 'AFTER-BACKUP-MARKER'")"
PREV="$(grep -o 'hospitalos_demo_pre_restore_[a-z0-9]*' "$WORK/restore.log" | head -1)"
expect "previous database kept with its data" "1" "$(owner_sql "$PREV" "select count(*) from hospital_settings where name = 'AFTER-BACKUP-MARKER'")"
ls "$ROOT/data/backups/"*pre-restore* > /dev/null 2>&1 && ok "safety backup taken before restoring" || bad "pre-restore backup"
H start --no-browser > /dev/null 2>&1 && ok "starts on the restored database" || bad "start after restore"
H health > /dev/null 2>&1 && ok "healthy after restore" || bad "health after restore"

echo "== stop"
H stop > "$WORK/stop.log" 2>&1 && ok "stop" || bad "stop"
expect "nothing left listening" "0" "$(lsof -nP -iTCP:$APP_PORT -sTCP:LISTEN | awk 'NR>1' | wc -l | tr -d ' ')"
expect "database data kept after stop" "11" "$(owner_sql hospitalos_demo 'select count(*) from users where is_demo')"

echo "== $pass passed, $failn failed"
[ "$failn" -eq 0 ]
