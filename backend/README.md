# PIIcasso 0.5 · PostgreSQL and account security

For container deployment, HTTPS, encrypted backups, release gates and observability, see the [Studio operations guide](../ops/README.md).

The gateway and Axum policy service both require PostgreSQL. A database outage fails closed. Browser sign-in uses an authenticator or an MFA-backed OpenID Connect session. The 0.5 browser SDK changes both login and signup to return a challenge.

## This Windows development installation

The dedicated PostgreSQL 19 server listens on 127.0.0.1 port 55436. Its data and generated credentials are under the ignored .piicasso directory. The embedded Windows binary package is a development convenience. Do not copy this cluster or its credentials into production. Use PowerShell 7 from the project root. After a reboot start PostgreSQL once, then run the three application processes in separate terminals.

```powershell
$bin = "$PWD/.toolchain/pg/node_modules/@embedded-postgres/windows-x64/native/bin"
& "$bin/pg_ctl.exe" start -D "$PWD/.piicasso/pgdata" -l "$PWD/.piicasso/pg.log" -o "-p 55436 -h 127.0.0.1"

./backend/start.ps1

. ./backend/local-env.ps1 gateway
node backend/gateway.mjs

npm --prefix chameleon run dev -- --host 127.0.0.1 --port 3000
```

Open http://127.0.0.1:3000/console.html. Create an account, scan the QR code in a TOTP authenticator and save the eight recovery codes securely. Create a workspace or redeem an invitation. Open the workspace menu to manage access, rotate codes and review or export events. If enrollment was interrupted, sign in again with the username and password to obtain a new setup challenge.

## Fresh deployment

1. Install Node 24.2+ and current stable Rust with platform TLS development libraries. Run npm ci --prefix backend, npm ci --prefix chameleon, npm --prefix chameleon run build and cargo build --release --locked --manifest-path backend/Cargo.toml.
2. Provision a dedicated supported PostgreSQL server (17 or newer), backups and a private database. Set NODE_ENV=production for both services. Supply PIICASSO_DATABASE_URL separately to each process as a PostgreSQL URI ending in ?sslmode=require. Both clients validate certificates using trusted roots. Plaintext database connections are only for loopback development. Keep credentials out of URLs in logs and traces.
3. With a separate schema owner, run node backend/database.mjs and create two non-owner LOGIN roles named pii_gateway and pii_policy using a secrets manager. Apply backend/grants.sql in that database. Never use the schema owner for runtime. Only the policy role may modify policy history. Both runtime roles may insert audit records and neither may delete or update them. The gateway performs membership checks across tenants, so it remains a trusted boundary.
4. Mount the same private gateway.key (32 random bytes as 64 hex characters) in each service's PIICASSO_DATA directory with restrictive permissions. Use separate writable directories per replica. Supply a separate stable 32-byte hex PIICASSO_MFA_KEY to the gateway through the secret store. Development falls back to mfa.key. Protect and back up this key independently. Replacing it without re-encryption makes enrolled secrets unreadable.
5. Set PIICASSO_ORIGIN to the exact HTTPS frontend origin. Serve the static build and proxy /v1/, /openapi.yaml and /healthz to the loopback gateway on 8790. Keep the Rust port 8788 private to that host. Preserve Origin and cookies. Disable request and response body logging, query logging on callbacks and credential tracing. Configure HSTS, clickjacking protection, a tested content security policy allowing data images for setup, TLS renewal, upstream limits, and clock synchronization.
6. Run the release binary and node backend/gateway.mjs under supervision. GET /healthz checks the gateway migration marker, Rust service version and policy database access. Check actual authenticated policy reads as a separate readiness probe. Local registration defaults off in production. Set PIICASSO_DISABLE_SIGNUP=0 only for controlled enrollment. A new user can create an independent workspace. Existing workspaces require an invitation.
7. Before live traffic validate the IdP, disaster recovery, load limits, and monitoring. OIDC handshakes use a five-minute in-memory binding, so route each handshake to one gateway. The default gateway cap is 240 requests per minute per process. Size it for deployment. Each service pool allows 12 connections. Policy snapshots grow with workspace history. Benchmark large tenants and plan archival. Forward events to restricted external storage and alert on recovery, denial and membership changes.

## Upgrade from 0.4

Stop writes and retain a protected backup of accounts.sqlite, its sidecars, tenants and the previous release. Before starting 0.5, set PIICASSO_DATA to the old directory and use the schema owner against a fresh initialized database to run node backend/import-v04.mjs once. It imports accounts, memberships, workspace events and tenant histories in a transaction, leaving the originals intact. Review migrated owners before opening access. Local users enroll on next password sign-in. Reissue invitations and service keys. Sessions, tokens, unredeemed invitations and pre-tenant policies.json are deliberately excluded. Verify tenant counts and active versions. For rollback before new writes, stop 0.5 and restore the saved release and files in isolation. After new writes, reconcile database changes before any rollback.

## Authentication and recovery

Local passwords use NFC, 15 or more characters and salted scrypt (N=131072, r=8, p=1). Opaque HttpOnly SameSite=Strict sessions have an eight-hour lifetime and 30-minute idle timeout. Authenticator seeds use AES-256-GCM bound to the account ID. The server generates QR images locally. A challenge lasts five minutes with five attempts. The gateway checks six-digit TOTP codes with a 30-second step and one step of clock drift, rejects reused steps, and stores account throttles in PostgreSQL.

- Forgot password requires an unused recovery code, a fresh authenticator code and a new password.
- Lost phone requires the current password and an unused recovery code. Pair and verify the replacement before the old factor is superseded. Beginning replacement consumes the code. If interrupted, use a different code.
- Both paths revoke all sessions, personal API keys and pending invitations to owned workspaces. Only digests of random 128-bit recovery codes are stored. Rotating the set requires a fresh authenticator code.
- There is no email reset or support override. Losing both factors or all recovery paths requires an independently verified organizational recovery procedure. TOTP is susceptible to phishing. For phishing-resistant access enforce passkeys at the IdP with an appropriate assurance policy.

## Audit and tenant boundaries

The gateway authenticates keys and sessions, derives tenant, principal and role from membership, and discards client identity assertions. Rust checks the gateway credential and role. The service loads the requested workspace snapshot from PostgreSQL and uses optimistic concurrency. Policy changes, supersessions and their events commit together.

Personal events cover local authentication, enrollment, recovery and rotation. Owners see workspace membership, invitation, credential, role denial and governance events. Unattributed failures are visible only in the database. The API supports cursor pagination and the console exports the current page as JSON. No password candidates, recovery codes or TOTP seeds belong in audit records. The audit trigger rejects updates, deletes and truncation. A database administrator can still alter the schema. Separate retention, off-site storage and monitoring remain operational responsibilities.

## Roles

| Role | Read policies and requests | Propose and withdraw own | Approve or reject another author | Check candidates | Manage members |
|---|---|---|---|---|---|
| Owner | Yes | Yes | No | Yes | Yes |
| Author | Yes | Yes | No | Yes | No |
| Reviewer | Yes | No | Yes | No | No |
| Viewer | Yes | No | No | No | No |

The original author cannot decide the same request even after a role change. Invite codes are bearer capabilities, single-use and valid for 24 hours. Deliver them over a trusted channel. Owners cannot grant another owner role or remove themselves. Policy API keys inherit governance permissions only. Evaluation keys are restricted to candidate checks. Membership operations require browser sessions. API keys expire after 30 days. Logout does not revoke existing application keys.

## OpenID Connect

Configure the gateway process with OIDC_ISSUER (exact HTTPS issuer), OIDC_CLIENT_ID, OIDC_CLIENT_SECRET and PIICASSO_ORIGIN (exact frontend origin, no trailing slash). Register the exact redirect URI <origin>/v1/auth/callback. The Windows local launcher sets the callback to http://127.0.0.1:3000/v1/auth/callback. Without an explicit origin the gateway defaults to port 5180. Configure an HTTPS reverse proxy for any hosted pilot, forward /v1 and /healthz unchanged and disable logging of callbacks, cookies, credentials and request bodies. Never put provider secrets in Vite variables.

The provider must support discovery, code flow, PKCE S256, signed ID tokens, and openid profile scopes. The callback checks state, nonce and signature using openid-client. Accounts are keyed by issuer and subject, never linked by display name. First sign-in creates an identity with no workspace membership. Invitations grant access. PIICASSO_SSO_ONLY=1 disables local passwords and access with local account credentials. The signed ID token must carry an amr array containing mfa or match an explicitly configured OIDC_MFA_ACR value. Only map an assurance class that requires MFA. Configure conditional access at your provider. Logout ends only the local session.

## Verification

Use a dedicated loopback PostgreSQL cluster. Set PIICASSO_TEST_DATABASE_URL to a test administrator connection ending in ?sslmode=disable with permission to create disposable databases. Run cargo build --locked --manifest-path backend/Cargo.toml, cargo test --locked --manifest-path backend/Cargo.toml and npm pack from sdk. From the repository root run node --test backend/*.test.mjs service/server.test.mjs. Port 18788 must be free. The OIDC test uses signed fixtures. Hosted provider compatibility, restore drills, external monitoring and production TLS still require deployment validation.

## Authenticated Studio check on Windows

With PostgreSQL running and the development Rust binary built, run `node backend/studio-check.mjs` from the repository root. Leave loopback ports 5180, 18788 and 18790 free. The check creates a disposable database on the local cluster, applies the normal gateway and policy grants, then starts a separate Rust instance, gateway and Vite proxy. It mounts the Studio React tree in jsdom. Requests go over HTTP and session cookies are carried between requests. Layout, native scrolling and confirmation dialogs require separate browser checks.

Four local accounts enroll using TOTP through the gateway. The check exercises workspace creation and invitations, candidate evaluation, policy review, preview and history, the SDK guide, credential issuance and revocation, recovery code rotation, event filtering, workspace isolation and sign-in. It verifies the resulting rows before disposing of the database. No credentials or candidate values are printed. Allow time for fresh authenticator codes.

### Browser verification

With Google Chrome installed and both projects’ npm dependencies installed, run `node backend/studio-check.mjs --chrome` from the repository root. The launcher runs Playwright against the same isolated services. Four separate browser contexts enroll through the UI using TOTP. The suite checks role-specific controls, desktop and mobile layouts, the animated and reduced-motion lock, policy decisions, simulator export, history, the SDK guide, role changes, audit attribution, key revocation, workspace switching and sign-out. It checks for failed HTTP responses, page exceptions and browser console errors, then verifies the persisted counts and removes the database.

For a manual browser run, start `node backend/studio-check.mjs --browser` from the repository root with the same prerequisites. Open [the isolated Studio](http://127.0.0.1:5180/console.html) and register accounts through the UI. Press Enter to print aggregate PostgreSQL results and remove the test database. The same cleanup runs after one hour if the process is still running.
