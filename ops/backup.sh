#!/usr/bin/env bash
set -euo pipefail
umask 077
export RESTIC_PASSWORD_FILE=/run/secrets/repository_password
export RESTIC_REPOSITORY_FILE=/run/secrets/repository
export RESTIC_CACHE_DIR=/tmp/cache
export AWS_SHARED_CREDENTIALS_FILE=/run/secrets/storage_credentials
export HOME=/tmp
export TMPDIR=/tmp
export PGSERVICEFILE=/run/secrets/pg_service
export PGSERVICE=backup
export PGSSLMODE=verify-full PGSSLROOTCERT=/run/secrets/db_ca PGCONNECT_TIMEOUT=10
export PGPASSFILE=/tmp/pgpass
cp /run/secrets/pgpass "$PGPASSFILE"
chmod 600 "$PGPASSFILE"
# The service file supplies only the address, database and read-only role.
if grep -qEv '^(\[backup\]|(host|port|user|dbname)=[A-Za-z0-9._-]+)$' "$PGSERVICEFILE"; then
 echo "Unexpected service file option" >&2; exit 1
fi
host=piicasso
latest() {
 restic dump --host "$host" --tag studio latest /studio.dump
}
snapshot() {
 # restic only commits a snapshot if the dump command succeeds.
 restic backup --host "$host" --tag studio --stdin-filename studio.dump --stdin-from-command -- pg_dump --no-password --format=custom --no-owner --no-acl
 latest | pg_restore --file=/dev/null
 restic check --read-data-subset=5%
 if [[ "${PRUNE:-0}" == 1 ]]; then
   restic forget --host "$host" --tag studio --keep-daily 14 --keep-weekly 8 --keep-monthly 12 --prune
 fi
}
case "${1:-}" in
 init) exec restic init ;;
 dump) latest ;;
 check) restic check --read-data ;;
 once) snapshot ;;
 schedule)
  while :; do
   # Run as a separate command so bash errexit covers each phase.
   if bash /backup.sh once; then
    stamp=$(date +%s)
    echo "$stamp" > /status/last
    ok=1
    delay=86400
   else
    echo "Backup failed, retrying in 15 minutes" >&2
    ok=0
    delay=900
   fi
   last=$(cat /status/last 2>/dev/null || echo 0)
   printf 'piicasso_backup_success %s\npiicasso_backup_last_success_seconds %s\n' "$ok" "$last" >/status/latest.tmp
   chmod 644 /status/latest.tmp
   mv /status/latest.tmp /status/latest.prom
   sleep "$delay" &
   wait $!
  done ;;
 *) exit 64 ;;
esac
