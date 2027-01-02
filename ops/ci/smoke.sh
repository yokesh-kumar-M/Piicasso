#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
export STUDIO_HOST=studio.test
SECRET_DIR=$(mktemp -d)
export SECRET_DIR
compose=(docker compose -p "studio-ci-$$" -f ops/compose.yml -f ops/ci/compose.yml)
cleanup() {
 "${compose[@]}" down --volumes --remove-orphans
 if ! rm -rf -- "$SECRET_DIR" 2>/dev/null; then
  sudo -n rm -rf -- "$SECRET_DIR" 2>/dev/null || docker run --rm --user 0:0 -v "$SECRET_DIR:/cleanup" alpine:3 rm -rf /cleanup/repo
  rm -rf -- "$SECRET_DIR"
 fi
}
trap cleanup EXIT
trap '"${compose[@]}" ps -a; "${compose[@]}" logs --tail 6 backup prometheus probe grafana alertmanager' ERR
(
 cd "$SECRET_DIR"
 openssl req -x509 -newkey rsa:2048 -nodes -days 1 -keyout ca.key -out db_ca -subj /CN=Studio-Test
 openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj /CN=db
 echo subjectAltName=DNS:db > extensions
 openssl x509 -req -in server.csr -CA db_ca -CAkey ca.key -CAcreateserial -days 1 -extfile extensions -out server.crt
 for f in gateway_key mfa_key repository_password grafana_password; do openssl rand -hex 32 > "$f"; done
 echo postgresql://pii_gateway:sample@db/studio?sslmode=require > gateway_url
 echo postgresql://pii_policy:sample@db/studio?sslmode=require > policy_url
 printf '[backup]\nhost=db\nport=5432\ndbname=studio\nuser=pii_backup\n' > pg_service
 echo db:5432:studio:pii_backup:sample > pgpass
 echo /repository > repository
 touch storage_credentials
 echo https://example.invalid/alerts > alert_webhook
 mkdir repo
 chmod 777 repo
 chmod 644 gateway_key mfa_key *_url db_ca pgpass pg_service repository* storage_credentials grafana_password alert_webhook
)
"${compose[@]}" up -d --wait db
psql=("${compose[@]}" exec -T db psql -X -U postgres -d studio -v ON_ERROR_STOP=1)
"${psql[@]}" <<'SQL'
CREATE ROLE pii_gateway LOGIN PASSWORD 'sample';
CREATE ROLE pii_policy LOGIN PASSWORD 'sample';
CREATE ROLE pii_backup LOGIN PASSWORD 'sample';
SQL
"${psql[@]}" < backend/schema.sql
"${psql[@]}" < backend/grants.sql
"${psql[@]}" < ops/backup-grants.sql

"${compose[@]}" up -d --no-build --wait --wait-timeout 180 gateway
"${compose[@]}" cp edge:/data/caddy/pki/authorities/local/root.crt "$SECRET_DIR/root.crt"
chmod 644 "$SECRET_DIR/root.crt"
client=(curl --noproxy studio.test --resolve studio.test:443:127.0.0.1 --cacert "$SECRET_DIR/root.crt" -fsS)
"${client[@]}" https://studio.test/healthz | grep -q piicasso
"${client[@]}" https://studio.test/piicasso.svg | grep 'PIICASSO' >/dev/null
test "$("${client[@]}" --range 0-255 -o /dev/null -w '%{http_code}' https://studio.test/media/mechanism.mp4)" = 206
"${client[@]}" -o /dev/null https://studio.test/media/dial.webp
"${client[@]}" https://studio.test/console.html | grep 'Policy Studio' >/dev/null
"${client[@]}" https://studio.test/v1/auth/session | grep -q registration
test "$(curl --noproxy studio.test --resolve studio.test:443:127.0.0.1 --cacert "$SECRET_DIR/root.crt" -so /dev/null -w '%{http_code}' https://studio.test/metrics)" = 404
"${compose[@]}" exec -T edge wget -qO- http://127.0.0.1:9091/metrics | grep piicasso_gateway_requests_total
"${compose[@]}" exec -T edge wget -qO- http://127.0.0.1:9092/metrics | grep piicasso_policy_requests_total
"${compose[@]}" exec -T edge wget -qO- http://127.0.0.1:9093/metrics | grep caddy_http_requests_total
"${compose[@]}" run --rm --no-deps backup init
"${compose[@]}" exec -T gateway sh -c 'cat > /tmp/root.crt' < "$SECRET_DIR/root.crt"
"${compose[@]}" exec -T -e NODE_EXTRA_CA_CERTS=/tmp/root.crt gateway node --input-type=module < ops/ci/roundtrip.mjs
"${compose[@]}" up -d --wait --no-build --wait-timeout 180
for n in {1..60}; do
 if "${compose[@]}" exec -T backup grep -q '^piicasso_backup_success 1' /status/latest.prom 2>/dev/null; then break; fi
 sleep 3
done
"${compose[@]}" exec -T backup grep -q '^piicasso_backup_success 1' /status/latest.prom
"${compose[@]}" exec -T backup /bin/bash /backup.sh check
# A valid repository must reject a wrong password and return no dump.
"${compose[@]}" exec -T backup bash -ec '
 echo invalid >/tmp/invalid
 export RESTIC_PASSWORD_FILE=/tmp/invalid RESTIC_REPOSITORY_FILE=/run/secrets/repository RESTIC_CACHE_DIR=/tmp/cache
 status=0
 restic dump --host piicasso --tag studio latest /studio.dump > /tmp/wrong.dump || status=$?
 test "$status" = 12 && test ! -s /tmp/wrong.dump
'

"${psql[@]}" -c 'CREATE DATABASE restore_check'
"${compose[@]}" exec -T backup /bin/bash /backup.sh dump | "${compose[@]}" run -T --rm --no-deps --entrypoint pg_restore -e PGPASSWORD=ephemeral -e PGSSLMODE=verify-full -e PGSSLROOTCERT=/run/secrets/db_ca backup --exit-on-error --single-transaction -h db -U postgres -d restore_check
test "$("${compose[@]}" exec -T db psql -U postgres -d restore_check -Atc 'SELECT name FROM workspaces')" = "Restore check"
# Studio and the restored clone must agree before accepting new requests.
for table in accounts workspaces members audit policies recovery migrations sessions tickets keys challenges throttle; do
 sql="SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t))::text,'[]'),'UTF8')),'hex') FROM $table t"
 original=$("${psql[@]}" -Atc "$sql")
 restored=$("${compose[@]}" exec -T db psql -U postgres -d restore_check -Atc "$sql")
 test -n "$original" && test "$original" = "$restored" || exit 1
done
test "$("${compose[@]}" exec -T db psql -U postgres -d restore_check -Atc "SELECT state->'history'->-1->>'version' FROM policies")" = 2
echo "Verified encrypted snapshot and restored version 2 across all 12 tables"
for n in {1..24}; do
 if "${compose[@]}" exec -T gateway node --input-type=module < ops/ci/monitor.mjs; then break; fi
 sleep 5
done
"${compose[@]}" exec -T gateway node --input-type=module < ops/ci/monitor.mjs
"${compose[@]}" exec -T prometheus promtool check config /etc/prometheus/prometheus.yml
"${compose[@]}" run --rm --no-deps --entrypoint amtool alertmanager check-config /etc/alertmanager/studio.yml
docker run --rm -v "$PWD/ops/monitor:/rules:ro" --workdir /rules --entrypoint promtool prom/prometheus:v3.5.0 test rules test.yml

# Reconnect the real application to the restored database. No production credentials are involved.
restore=("${compose[@]}" exec -T db psql -X -U postgres -d restore_check -v ON_ERROR_STOP=1)
"${restore[@]}" < backend/grants.sql
"${restore[@]}" < ops/backup-grants.sql
# Preserve only the synthetic sign-in fixture under the private temporary directory.
(umask 077; "${compose[@]}" exec -T gateway cat /tmp/drill.json > "$SECRET_DIR/drill.json")
"${compose[@]}" stop gateway policy
"${restore[@]}" -c 'TRUNCATE sessions, tickets, keys, challenges'
for role in gateway policy; do
 printf 'postgresql://pii_%s:sample@db/restore_check?sslmode=require\n' "$role" > "$SECRET_DIR/${role}_url"
done
"${compose[@]}" up -d --no-deps --no-build --force-recreate --wait --wait-timeout 120 policy gateway
"${compose[@]}" exec -T gateway sh -c 'cat > /tmp/root.crt' < "$SECRET_DIR/root.crt"
"${compose[@]}" exec -T gateway sh -c 'umask 077; cat > /tmp/drill.json' < "$SECRET_DIR/drill.json"
"${compose[@]}" exec -T -e RESTORE_DRILL=verify -e NODE_EXTRA_CA_CERTS=/tmp/root.crt gateway node --input-type=module < ops/ci/roundtrip.mjs
test "$("${restore[@]}" -Atc 'SELECT count(*) FROM sessions')" = 1
