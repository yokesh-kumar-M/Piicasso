# Piicasso on Vercel and Render

This is a **personal pilot** deployment. The Vite frontend and SDK share a Vercel origin with the proxied API. A single Render Docker web service runs the gateway on the assigned public port and Rust on loopback. An external PostgreSQL database holds durable application state. The Docker Compose services for Restic, Grafana, Prometheus and alerting are separate and are not deployed by this Blueprint.

## 1. Import the source

Select the **deploy/vercel-render** branch of the Piicasso repository in both services. The default branch contains a different version. If using the archive instead, extract it to a clean folder and put its contents on a branch with that same name. Put `vercel.mjs`, `render.yaml`, `backend/`, `sdk/` and `chameleon/` at the repository root. Do not include local credentials or a .env file. Choose a unique frontend project name and corresponding stable domain, for example `https://your-project.vercel.app`. Check the assigned domain after importing and correct Render if the name changes.

## 2. Prepare a separate PostgreSQL database

Use a new database on an isolated PostgreSQL project, for example [Neon Free](https://neon.com/docs/introduction/plans). Pick a region near your Render service. Choose a direct connection with TLS and a publicly trusted certificate. [Render Free Postgres expires in 30 days](https://render.com/docs/free). Do not use the local development database or store data in the Render container.

Use the owner's account only from a trusted terminal with psql installed. The database owner must be able to create roles and tables. Run from the archive root. Replace the three placeholders. Use the secure connection settings recommended by your provider for the administration connection.

```sh
psql "host=YOUR_DIRECT_HOST dbname=YOUR_DATABASE user=YOUR_OWNER sslmode=verify-full sslrootcert=system" -X -W -f ops/cloud/init.psql
```

Use a recent psql client that supports system roots, or use the provider's trusted CA file as sslrootcert. Type different password-manager-generated passwords for the two restricted service roles at the prompts. Expect a migration result of 0.5. Do this only once on an empty project. The local file uses psql commands, so it must run in psql.

## 3. Create the API

Open [Render Blueprints](https://dashboard.render.com/blueprints), select the deploy/vercel-render branch when creating the Blueprint and review `render.yaml`. Confirm one Free Docker service. Supply these values directly in Render's secret settings. Never send them in chat or put them into Vercel.

| Render setting | Value |
| --- | --- |
| PIICASSO_ORIGIN | Exact frontend HTTPS origin, without a path or trailing slash |
| PIICASSO_GATEWAY_DATABASE_URL | postgresql://pii_gateway:ENCODED_PASSWORD@DIRECT_HOST:5432/DATABASE?sslmode=require |
| PIICASSO_POLICY_DATABASE_URL | postgresql://pii_policy:ENCODED_PASSWORD@DIRECT_HOST:5432/DATABASE?sslmode=require |
| PIICASSO_MFA_KEY | A persistent random 32-byte key in 64 hexadecimal characters |

Generate the MFA key privately with `openssl rand -hex 32` or a secure password manager. Store a separate encrypted recovery copy. Keep it unchanged across releases. Use URL-encoded database passwords and the exact runtime query string shown above. Both application clients validate server certificates. The service creates an internal, temporary gateway key each time it starts.

The Blueprint sets signup off and automatic deploys off. Use a manual deployment after changes. Wait for `https://YOUR-SERVICE.onrender.com/healthz` to return JSON with service piicasso and matching version and gateway values. Verify this before routing the frontend.

## 4. Launch the frontend

Use your intended Vercel account. Create an empty project before connecting Git, or deploy from a clean checkout of deploy/vercel-render with the [Vercel CLI](https://vercel.com/docs/cli/deploy). Verify the production branch is deploy/vercel-render before enabling Git builds. Avoid an automatic first deployment from main. Select **Other**, use the repository root, Node 24, and leave command overrides unset. Add `PIICASSO_RENDER_ORIGIN=https://YOUR-SERVICE.onrender.com` with your exact Render URL and no trailing slash. Set it before deploying. The project reads it at build time using [Vercel programmatic configuration](https://vercel.com/docs/project-configuration/vercel-ts). Use a separate backend for previews or disable unneeded preview deployments. Never point untrusted preview code at production credentials.

The build runs `npm ci --prefix chameleon` and `npm --prefix chameleon run build`. Output lives in `chameleon/build`. Vercel proxies /v1/*, /openapi.yaml and /healthz. Both /login and /onboarding go through the frontend entrypoint. Keep calls on the frontend origin so session cookies and the gateway's origin checks work. If the assigned production hostname differs from step 1, update PIICASSO_ORIGIN in Render and redeploy the backend. After changing the Render URL, redeploy Vercel as well.

## 5. Enroll and verify

- Check /healthz, /console.html, /login and /v1/auth/session on the production Vercel domain. Verify the browser request remains on the Vercel origin. Check that /metrics returns 404 on Render.
- For a closed pilot, provision the initial owner with controlled enrollment or configure an existing MFA-backed OIDC identity provider. The OIDC callback is `https://YOUR-FRONTEND/v1/auth/callback`. For controlled local enrollment, temporarily set PIICASSO_DISABLE_SIGNUP to 0 in Render and redeploy. While enabled anyone who can reach the site can register. Use only in an approved registration window. Enroll the owner and other pilot accounts at /onboarding, save their recovery codes privately, then restore 1 and redeploy. Check a signed-out session shows registration disabled. Workspace invitations require existing accounts.
- Sign in again, create a workspace and invite an author, reviewer and viewer. Exercise a proposal, independent approval and live decision. Verify the session and policy persist after a backend restart. Check the SDK against the same Vercel URL. Keep secrets and real passwords out of test inputs.
- Inspect the network panel. A fresh page issues an anonymous GET /healthz, then another every 15 minutes while the page runs. A suspended tab checks for overdue work on return. No periodic browser checks run with all tabs closed. Each open page has its own timer. Render's native readiness checks and authenticated session checks are separate. The landing footer shows the latest result. The gateway checks both the database and Rust. The first page load can wait for a cold start. Only a read-only initial session lookup has the extended timeout.
- [Render can sleep after 15 minutes of inactivity](https://render.com/docs/free). Browser checks do not provide an always-on guarantee. [Vercel Hobby cron runs at most once daily](https://vercel.com/docs/cron-jobs/usage-and-pricing). For independent 24-hour monitoring, configure an external availability monitor on the Vercel /healthz endpoint and consider its impact on database usage.
- Review [Vercel Hobby terms](https://vercel.com/legal/terms) before commercial use. Track database compute, backup retention, free hours and transfer. Verify off-site backups and restoration separately before using customer data.
