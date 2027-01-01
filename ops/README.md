# Piicasso Studio operations

This is the single-host Linux deployment for the Rust policy service, Node gateway and Studio. The older root Compose file targets a separate application. Use Docker Engine with Compose 2.39 or newer. Run commands from the repository root.

## Architecture and limits

Caddy serves the compiled Vite assets and forwards the API over loopback. Gateway and Rust share the edge network namespace but run as separate unprivileged processes with separate secret mounts. Only TCP 80 and 443 accept public traffic. The Grafana port binds to host loopback. Keep the Docker network private to the stack and deny direct routing to container addresses. HTTP between local processes and monitoring traffic stays inside this trust boundary. A compromised Docker host can access secrets.

PostgreSQL runs outside Compose. Use an independently managed TLS database with point-in-time recovery, tested failover and restricted inbound access. The backup image ships PostgreSQL 18 tools for servers 17 and 18. For 19 or later change the backup base image to the matching server major and run the restore test with that major before rollout. The Windows development database is separate.

This topology has one edge and a single failure domain. Recreating the edge also recreates the application namespace. Expect interruption during updates. Scale beyond one host only after addressing OIDC callback affinity, rate limits, database pool capacity, secret distribution and duplicate backup scheduling. Use an independent external availability check because an outage of the whole host also stops its alerting.

## Provisioning and secrets

1. Point a public DNS hostname at the server. Permit inbound TCP 80 and 443 and outbound access for registry, certificate issuance, database, storage, identity and alerts. Choose a DNS name reachable from the probe container.
2. Create the database and apply backend/schema.sql as a schema owner using a transaction. Create separate LOGIN roles pii_gateway, pii_policy and pii_backup. Apply backend/grants.sql and ops/backup-grants.sql as that owner. Keep the schema owner off the runtime host. See [the identity runbook](../backend/README.md) for legacy data migration, IdP enrollment and access policy.
3. Copy ops/host.env.example to /opt/piicasso/host.env. Use simple unquoted KEY=value entries. Set STUDIO_HOST to a bare DNS name without slash or port. Do not set TLS_MODE in production. Caddy handles issuance and renewal using the persistent certs volume. Protect and back up this volume. Keep local signup disabled unless supervised enrollment is needed.
4. Have the host secret manager materialize the following files under SECRET_DIR, default /run/piicasso, before starting Compose. Use a root-owned private directory on tmpfs. Give each file read access only to its container UID via ownership or ACL. Application and backup UIDs are 10001, Grafana uses 472, Alertmanager uses 65534. Verify effective IDs for the selected images and user namespace mapping. Compose file secrets are mounts. They provide no encrypted vault, rotation or boot-time provisioning themselves.
5. Configure OIDC with the optional overlay and a production MFA assurance policy. If using CD, enable the overlay with /opt/piicasso/use-oidc. Without an IdP and with registration disabled, provision the initial owner in a controlled enrollment window before opening traffic.

| Secret file | Contents |
| --- | --- |
| gateway_key | Random 32 bytes encoded as 64 hex characters, shared by gateway and Rust only |
| mfa_key | Separate persistent 32-byte hex encryption key. Preserve the existing key on upgrades. Escrow separately from the database. |
| gateway_url, policy_url | Separate PostgreSQL URLs for the matching users, ending in ?sslmode=require. URL-encode credentials. |
| db_ca | Trusted PostgreSQL root CA certificate in PEM. Use a server DNS name matching the certificate. |
| pg_service | Four connection parameters and a section header as shown below |
| pgpass | A single host:port:database:pii_backup:password entry in libpq password-file format |
| repository | A dedicated initialized Restic repository, e.g. s3:https://s3.example.org/studio-backups/production |
| repository_password | Strong repository passphrase escrowed independently |
| storage_credentials | AWS shared credentials file with a default profile scoped to the backup prefix. For instance identity supply an empty file and verify the provider chain. |
| grafana_password | Bootstrap password. Rotate an existing Grafana administrator through Grafana itself. |
| alert_webhook | HTTPS URL for an Alertmanager-compatible webhook receiver |
| oidc_client_secret | Required by the OIDC overlay only |

Example pg_service file

```ini
[backup]
host=db.example.org
port=5432
dbname=studio
user=pii_backup
```

For a credential rotation, stage the replacement in the vault, materialize it, recreate affected containers, verify readiness and revoke the previous credential. Rotate gateway_key on both services together. Never replace mfa_key in place without re-encrypting existing seeds. Keep repository credentials and decryption keys available to the disaster recovery team outside the host. Limit log access and exclude cookies, URLs with callbacks, request bodies and credential files from collection.

## Initial launch

Use the same Compose project name for manual deployment and CD. Add -f ops/oidc.yml after the main Compose file when needed.

```bash
stack=(docker compose -p piicasso --env-file /opt/piicasso/host.env -f ops/compose.yml)
"${stack[@]}" config -q
"${stack[@]}" build --pull edge policy gateway backup
# Only for a brand-new, empty repository
"${stack[@]}" run --rm --no-deps backup init
"${stack[@]}" run --rm --no-deps backup once
"${stack[@]}" up -d --wait --wait-timeout 180
"${stack[@]}" ps
```

Verify /healthz, /console.html, /v1/auth/session and a real authenticated policy read. Confirm /metrics returns 404 externally. HSTS is enabled for one year. Check DNS, TLS renewal and the emergency recovery plan before exposing the hostname.

## Backups and restore

The worker runs immediately, waits 24 hours after success, and retries failures after 15 minutes. It streams a custom-format pg_dump into Restic using --stdin-from-command, decodes the latest archive with pg_restore, and checks a subset of repository data. A typed success metric is updated after the checks. Dumps contain sensitive application data. Use a dedicated remote repository, independent immutable copies, and separate maintenance credentials. The default job does not prune. Set a retention policy before operation. PRUNE=1 in a controlled maintenance run keeps 14 daily, 8 weekly and 12 monthly snapshots and removes unreferenced data. Review retention and storage permissions before using that option. Avoid concurrent writers during maintenance. Database role definitions, object grants, external secrets and certificates are outside this dump.

For a restore drill, use an isolated empty database with no live clients. Provision matching roles first. Supply the destination via a protected local libpq service named studio_restore configured for verify-full. Set the destination password via a protected passfile. Use a compatible pg_restore client. The following command restores the latest tagged backup. Run only after confirming the service points to the empty drill database.

```bash
set -euo pipefail
"${stack[@]}" run --rm --no-deps backup check
"${stack[@]}" run -T --rm --no-deps backup dump |
  pg_restore --dbname='service=studio_restore' --exit-on-error --single-transaction --no-owner --no-acl
psql 'service=studio_restore' -X -v ON_ERROR_STOP=1 -f backend/grants.sql -f ops/backup-grants.sql
psql 'service=studio_restore' -X -v ON_ERROR_STOP=1 -c 'SELECT version FROM migrations; SELECT count(*) FROM policies; SELECT count(*) FROM audit;'
```

Verify tenant histories, audit timestamps, MFA and sample authenticated reads against a separately configured instance. Before a disaster cutover invalidate restored sessions, challenges, tokens, invitations and any recovery material whose revocation may have been rolled back. Reconcile changed passwords, memberships and MFA with independent records before enabling access. Record actual restore time and latest recoverable transaction. Repeat drills regularly. A daily dump alone cannot meet a short recovery point objective.

## Monitoring

Tunnel localhost:3300 over SSH to reach Grafana. Open Piicasso · Service health. Prometheus retains up to 30 days or 10 GB. The dashboard covers public HTTPS, certificate lifetime, backup age, scrape availability, edge throughput, gateway latency and errors, authorization denials, Rust response time and pool usage. Blackbox checks the root, console and health endpoint. It cannot detect all JavaScript or authenticated workflow failures.

Review ops/monitor/alerts.yml for thresholds. Validate delivery through a test receiver before going live. On a failed probe, inspect edge health and DNS, then gateway readiness and database access. On backup failure, inspect worker logs, repository access and disk usage, then test a new dump and verify the latest restore. If the pool saturates, inspect active database queries and service load before changing pool sizes. Keep database-native monitoring for replication lag, storage and recovery windows enabled. This stack does not configure the provider's database monitoring or external paging service.

## CI and delivery

The Studio delivery workflow tests the SDK and Rust service, builds all four images, and runs ops/ci/smoke.sh against a disposable TLS database. The smoke test checks private metrics and restores a fixture from an encrypted repository. Run only on a dedicated Linux runner with ports 80 and 443 free. It uses throwaway credentials. Manual workflow dispatch verifies without publishing.

Protect studio-v* tags. Tag pushes publish the tested images to GHCR and save their immutable digests. Deployment requires a dedicated runner labeled piicasso-production with Docker permissions, a protected production environment restricted to trusted tags and reviewers, a writable /opt/piicasso/releases directory and repository variable STUDIO_DEPLOY=enabled. Never route untrusted pull requests to this runner. Provision the schema, secrets, host configuration and repository first. The release script checks public HTTPS and attempts rollback to the previous release on failure. No automatic schema changes or database rollback occur. A first deployment has no prior release. Keep changes backward compatible and retain previous image digests. Review dependency and image vulnerabilities, pin approved vendor image digests and enforce registry policies before release.

## Windows Docker rehearsal

Run `./ops/qualify.ps1` from PowerShell on this workstation. It starts the dedicated `Piicasso-Docker` WSL distribution and stages selected repository files on the Linux filesystem. Docker Engine and the Compose plugin run inside that distribution. Keep the WSL virtual disk in `.toolchain/ops/linux` intact. Ports 80, 443 and 3300 must be free. Run one rehearsal at a time.

The launcher builds four local images and runs the same isolated test as CI. The test provisions disposable PostgreSQL 17 with TLS, a private test CA, a local Restic repository and synthetic accounts. It checks the Studio assets and video range requests, exercises MFA and independent approval through HTTPS, waits for a scheduled backup and checks the entire repository. An intentional wrong-password read must fail with zero output. The test restores to a second database, compares twelve tables, clears temporary access records, then reconnects the gateway and policy service to the restored database. A new MFA login, workspace membership, policy evaluation and the original approval event must all succeed. The monitoring checks cover Grafana provisioning, eight targets, three HTTPS probes, backup metrics and alert rules.

The test tears down its disposable project, volumes, temporary certificates and repository. It leaves the Docker images cached. A successful run does not validate off-site retention, production OIDC, public DNS, external alert delivery or recovery time under production load.

## Windows monitoring preview

This workspace has checksum-verified Prometheus 3.5.0 and blackbox_exporter 0.27.0 in .toolchain/ops/tools. Set PIICASSO_POLICY_METRICS=127.0.0.1:19092 for Rust and PIICASSO_METRICS_HOST=127.0.0.1 for the gateway before restarting them. Start Studio on port 5180 and run ./ops/monitor-local.ps1. The preview uses loopback only, 24-hour retention and a 256 MB size limit. Check http://127.0.0.1:19090/targets. It excludes the production backup job, certificate checks and notification receiver.
