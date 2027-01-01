#!/usr/bin/env bash
# One-time initialization for a new pilot. Never regenerate existing credentials.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
if [[ $EUID != 0 || $# != 1 || ! $1 =~ ^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$ ]]; then
  echo "Run as root with one bare lowercase DNS hostname." >&2
  exit 1
fi
root=/etc/piicasso-pilot
if [[ -e "$root" || -L "$root" ]]; then
  echo "Pilot configuration exists. Keep it and follow the resume instructions." >&2
  exit 1
fi
install -d -m 0700 "$root" "$root/secrets"
printf 'STUDIO_HOST=%s\nSECRET_DIR=%s/secrets\nPIICASSO_DISABLE_SIGNUP=1\n' "$1" "$root" > "$root/host.env"
cd "$root/secrets"
for key in db_admin gateway_key mfa_key repository_password grafana_password; do
  openssl rand -hex 32 > "$key"
done
for service in policy gateway backup; do
  pw=$(openssl rand -hex 32)
  printf "CREATE ROLE pii_%s LOGIN PASSWORD '%s';\n" "$service" "$pw" >> "$root/roles.sql"
  if [[ $service == backup ]]; then
    printf 'db:5432:studio:pii_backup:%s\n' "$pw" > pgpass
  else
    printf 'postgresql://pii_%s:%s@db:5432/studio?sslmode=require\n' "$service" "$pw" > "${service}_url"
  fi
done
unset pw
printf '[backup]\nhost=db\nport=5432\ndbname=studio\nuser=pii_backup\n' > pg_service
openssl req -x509 -newkey rsa:3072 -nodes -days 1825 -subj /CN=Piicasso-Pilot-CA \
  -addext 'basicConstraints=critical,CA:TRUE' -keyout "$root/ca.key" -out db_ca
openssl req -newkey rsa:2048 -nodes -subj /CN=db -keyout db_key -out "$root/db.csr"
printf 'subjectAltName=DNS:db\nextendedKeyUsage=serverAuth\n' > "$root/db.ext"
openssl x509 -req -in "$root/db.csr" -CA db_ca -CAkey "$root/ca.key" -CAcreateserial \
  -days 365 -extfile "$root/db.ext" -out db_cert
chmod 644 db_cert
touch repository storage_credentials alert_webhook
chown 10001:10001 gateway_key mfa_key gateway_url policy_url db_ca pgpass pg_service repository repository_password storage_credentials
chown 472:472 grafana_password
chown 65534:65534 alert_webhook
echo "Pilot files created. Complete storage and alert settings per ops/pilot/README.md."
