# Piicasso on a zero-cost pilot VM

Use this for a low-traffic evaluation on an empty VM. The pilot adds PostgreSQL 17 with a persistent Docker volume, a private TLS certificate and separate service accounts to [the existing stack](../compose.yml). It keeps Caddy, Studio, Rust and the gateway on one origin. Database and web traffic share a failure domain. Allow for downtime, loss of changes since the last backup and possible VM reclamation. Use the [managed database runbook](../README.md) before handling customer secrets or promising availability.

## 1. Provision only free resources

- Choose an [Oracle Cloud Free Tier](https://www.oracle.com/cloud/free/faq/) account with Always Free eligibility. Card verification can place a temporary hold. Stay on the free account. Check the creation and post-trial estimates before provisioning anything.
- In the home region use one **Always Free eligible** Ubuntu 24.04 ARM64 VM, VM.Standard.A1.Flex, 2 OCPUs, 12 GB RAM, 50 GB boot disk and one public IPv4 address. Count existing resources against the [current limits](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm). If capacity is unavailable, try another availability domain or retry later. Avoid paid shapes, reserved addresses and load balancers.
- Use a public subnet with an internet gateway. Allow TCP 80 and 443 to the VM. Restrict SSH to your admin IP. Remove broader SSH rules and check both IPv4 and IPv6. No database, Grafana, metrics or API service ports should be open. Use cloud ingress rules and verify the host firewall too. [Docker port publishing can bypass UFW](https://docs.docker.com/engine/install/ubuntu/).
- Point an available [Duck DNS](https://www.duckdns.org/) subdomain at the VM IPv4. Check for stale AAAA records. Verify DNS from outside the VM. Caddy needs the correct hostname, [reachable ports and persistent certificate storage](https://caddyserver.com/docs/automatic-https). Only use a hostname you control for the long term. This project enables one year of HSTS.
- Create a private Standard Object Storage bucket in the same home region. Use a dedicated principal restricted to that bucket and create an [OCI customer secret key](https://docs.oracle.com/en-us/iaas/Content/Object/Tasks/s3compatibleapi.htm). Restic needs bucket listing and object read, write and delete for locks and maintenance. Use a dedicated empty bucket. Keep usage below 10 GB and 50,000 requests/month with a safety margin. Track both limits. Keep an independent, encrypted recovery copy outside the account.

## 2. Get the right source on the VM

On Windows, inspect `git status --short`. The working tree includes new files. A clone of an older commit can miss the entire deployment. Use a reviewed private commit containing `backend`, `chameleon` including public media, `sdk`, `ops` including `ops/pilot`, lockfiles and `.gitattributes`. Exclude `.piicasso`, `.toolchain`, environment files, credentials, local databases, build products and dependency directories. Do not blindly stage the working tree.

Install [Docker Engine, Buildx and the Compose plugin](https://docs.docker.com/engine/install/ubuntu/) using Docker's apt repository. Install Git, OpenSSL and curl. Clone that private commit using a read-only deploy key and verify its revision. Use native ARM builds on the VM. Allow time for the first Rust compile.

Run the following blocks in Bash from the repository root. Use a new VM with standard rootful Docker and no user namespace remapping. Substitute your hostname once.

```bash
set -euo pipefail
host=your-chosen-name.duckdns.org
sudo docker compose version   # 2.39 or newer
test -s chameleon/public/media/mechanism.mp4
test -s ops/pilot/compose.yml
sudo bash ops/pilot/prepare.sh "$host"
```

The helper creates fresh keys under the root-only directory `/etc/piicasso-pilot`. It refuses to overwrite existing credentials. These are persistent files for a pilot. Anyone with host root or Docker access can read them. Protect a separate encrypted copy of the configuration, especially `mfa_key`, `repository_password`, and the database recovery material. Move the CA signing key off the VM after securely saving it. Renew the internal database certificate before its 365-day expiration. Caddy renews only the public certificate.

## 3. Connect encrypted backups and alerts

In the same shell, use the following commands to populate the files. The prompts read secrets without placing values in shell history. Use the exact [S3 compatibility endpoint for the bucket's namespace and region](https://docs.oracle.com/en-us/iaas/Content/Object/Tasks/s3compatibleapi.htm) in [Restic's S3 repository format](https://restic.readthedocs.io/en/stable/030_preparing_a_new_repo.html). Replace all placeholders. Use a real Alertmanager-compatible HTTPS receiver you control. If you have none, leave the monitoring services off as described in step 6.

```bash
cfg=/etc/piicasso-pilot
s=$cfg/secrets
sudo -v
printf '%s\n' 's3:https://NAMESPACE.compat.objectstorage.REGION.oci.customer-oci.com/BUCKET' | sudo tee "$s/repository" >/dev/null
read -rsp 'OCI access key ID: ' id; echo
read -rsp 'OCI customer secret key: ' secret; echo
printf '[default]\naws_access_key_id=%s\naws_secret_access_key=%s\n' "$id" "$secret" | sudo tee "$s/storage_credentials" >/dev/null
unset id secret
read -rsp 'HTTPS alert webhook, or Enter to skip monitoring: ' hook; echo
if [[ -n "$hook" ]]; then
  printf '%s\n' "$hook" | sudo tee "$s/alert_webhook" >/dev/null
fi
unset hook
```

## 4. Build and initialize

For a new shell, return to the repository root and run this block to recover the command variables. Keep the project name `piicasso-pilot` consistent. The production CD job uses a different topology and project name. Leave it disabled.

```bash
set -euo pipefail
cfg=/etc/piicasso-pilot
s=$cfg/secrets
host=$(sudo sed -n 's/^STUDIO_HOST=//p' "$cfg/host.env")
dc=(sudo docker compose -p piicasso-pilot --env-file "$cfg/host.env" -f ops/compose.yml -f ops/pilot/compose.yml)
db=("${dc[@]}" exec -T -u postgres db psql -X -v ON_ERROR_STOP=1 -d studio)
"${dc[@]}" config -q
```

Build the four images and start the database. The first build runs natively on the VM, so it does not rely on the architecture of an existing image in the registry.

```bash
"${dc[@]}" build --pull edge policy gateway backup
"${dc[@]}" up -d --wait --wait-timeout 120 db
```

Only on the first launch, initialize the empty database and a fresh bucket. If interrupted, use `"${db[@]}" -c '\dt'` to check schema state before resuming. Never repeat initialization against an existing database or Restic repository.

```bash
sudo cat "$cfg/roles.sql" backend/schema.sql backend/grants.sql ops/backup-grants.sql |
  "${db[@]}" --single-transaction -f -
"${dc[@]}" run -T --rm --no-deps backup init
"${dc[@]}" run -T --rm --no-deps backup once
"${dc[@]}" run -T --rm --no-deps backup check
```

Verify the repository and restore before using the site. This creates a separate empty database named `pilot_restore_check`. On a later drill, use a new database name throughout. Stop on any error. Never pipe a restore into the active database.

```bash
"${db[@]}" -c 'CREATE DATABASE pilot_restore_check'
"${dc[@]}" run -T --rm --no-deps backup dump |
  "${dc[@]}" exec -T -u postgres db pg_restore -d pilot_restore_check --single-transaction --exit-on-error --no-owner --no-acl
"${dc[@]}" exec -T -u postgres db psql -X -d pilot_restore_check -c 'SELECT version FROM migrations'
```

Expect version `0.5` for the current release. Repeat after real activity, compare row counts and follow the [recovery instructions](../README.md) for grants and revocations. Treat restored copies as sensitive. Remove them securely once the drill is recorded.

## 5. Start HTTPS and enroll the first users

Start with public signup disabled. Run from the same Bash session.

```bash
"${dc[@]}" up -d --wait --wait-timeout 180 gateway
curl -fsS "https://$host/healthz"
curl -fsS "https://$host/v1/auth/session"
curl -fsS -o /dev/null "https://$host/console.html"
test "$(curl -sS -o /dev/null -w '%{http_code}' "https://$host/metrics")" = 404
```

Caddy may need a minute for the first certificate. If these checks fail, inspect `"${dc[@]}" ps`, public DNS, the firewall and `"${dc[@]}" logs --tail 40 edge`. Keep TLS verification enabled.

1. After the certificate is working, restrict HTTPS ingress to the designated enrollment IPs using OCI networking. Verify an unrelated connection cannot reach the site. Check for permissive security lists and IPv6 rules too.
2. Run `sudoedit /etc/piicasso-pilot/host.env` and set `PIICASSO_DISABLE_SIGNUP=0`. Run `"${dc[@]}" up -d --no-deps --force-recreate --wait gateway`.
3. From an allowed address, open `https://YOUR-HOST/console.html?mode=create`. Register the owner, enroll MFA, save the recovery codes privately and create the workspace. Enroll the other pilot users separately. Invite them through **Workspace → Members**. Each user needs an account to redeem an invitation.
4. Immediately restore `PIICASSO_DISABLE_SIGNUP=1` and rerun the gateway command. From a signed-out session verify that `/v1/auth/session` reports `registration: false`. Verify MFA login, a policy read and the correct workspace on the real hostname. Only then allow wider HTTPS access. Restore normal 80/443 reachability for certificate renewal. For SSO see [the OIDC overlay](../oidc.yml) and the [identity guide](../../backend/README.md).

## 6. Start the scheduler and monitoring

```bash
if sudo test -s "$s/alert_webhook"; then
  "${dc[@]}" up -d --wait --wait-timeout 180
else
  "${dc[@]}" up -d --wait --wait-timeout 180 gateway backup
fi
"${dc[@]}" ps
```

The scheduler backs up immediately and then daily after success. Check for `piicasso_backup_success 1` with `"${dc[@]}" exec -T backup cat /status/latest.prom` after it finishes. Verify the actual bucket, check monthly object requests and storage, and plan retention. The default does not prune. Follow the [maintenance procedure](../README.md). Never expire individual Restic objects using a bucket lifecycle policy.

With monitoring enabled, reach Grafana through an SSH tunnel from your workstation using `ssh -N -L 3300:127.0.0.1:3300 ubuntu@YOUR-HOST` and open `http://127.0.0.1:3300`. The initial admin secret is in the protected `grafana_password` file. Verify the targets and alert delivery. The local probe resolves the host inside Docker, so use an independent external uptime check for internet reachability.

For an update, verify a current backup first, check out a reviewed revision, review migrations, rebuild and repeat step 6. Check HTTPS and authenticated access again. Do not run `down -v` on the pilot. It would remove persistent data. Keep the previous release and a separate recovery copy available. Before stopping a pilot, export recovery material and verify the backup outside the host.
