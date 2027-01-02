# PIIcasso Studio

[![Release](https://img.shields.io/github/v/release/yokesh-kumar-M/Piicasso?label=release)](https://github.com/yokesh-kumar-M/Piicasso/releases/latest)
[![CI Pipeline](https://github.com/yokesh-kumar-M/Piicasso/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/yokesh-kumar-M/Piicasso/actions/workflows/ci.yml)
[![CodeQL](https://github.com/yokesh-kumar-M/Piicasso/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/yokesh-kumar-M/Piicasso/actions/workflows/codeql.yml)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)

Self-hosted password policy governance, dual-control change review, and deterministic candidate evaluation API (**v0.5.0**).

- **Live Frontend (Vercel):** https://pii-casso.vercel.app/
- **Live Policy Console:** https://pii-casso.vercel.app/console.html
- **Live API Health (Render):** https://piicasso-api.onrender.com/healthz
- **OpenAPI 3.1 Spec:** [backend/openapi.yaml](backend/openapi.yaml)
- **Production Branch:** `release/2027.01` (synchronized with `main`)

---

## Highlights

- **Rust (Axum) Policy Engine** — Deterministic, low-latency password evaluation with Unicode NFC normalization, zeroized candidate buffers, minimum-length rules (`8–128`), exact blocklist checks, and organization-term context rules (up to `64` terms).
- **Dual-Control Review Workflow** — Optimistic-concurrency policy proposals, independent approve/reject enforcement (authors cannot decide their own proposals even after a role change), withdraw/supersede history, and live preview comparisons without persisting candidate values.
- **Zero-Trust Identity & Gateway** — Node.js gateway validates every browser session and scoped API key, derives tenant/principal/role strictly from PostgreSQL membership, strips client identity headers, and proxies to the loopback-only Rust service over a rotated internal bearer key.
- **MFA-First Authentication** — Local accounts use `scrypt` (`N=131072, r=8, p=1`), AES-256-GCM encrypted TOTP seeds, replay protection, and 8 single-use recovery codes. OpenID Connect supports IdP-enforced MFA (`amr: ["mfa"]` / `OIDC_MFA_ACR`) as well as direct **Google OAuth paired with Piicasso's built-in TOTP MFA** (`OIDC_APP_MFA=1`).
- **Separated PostgreSQL Roles** — Runtime traffic uses two non-owner roles (`pii_gateway` and `pii_policy`) against PostgreSQL 17/18; an immutable trigger rejects `UPDATE`, `DELETE`, and `TRUNCATE` on the `audit` table.
- **Studio UI & Client SDK** — Vite + React 19 landing page and management console (`chameleon/`), paired with the typed `@piicasso/sdk` client package (`sdk/`).

---

## Architecture

### Cloud deployment (`release/2027.01`: Vercel + Render + Neon)

```mermaid
flowchart LR
    U["Browser / API Client"] -->|HTTPS| V["Vercel Edge (vercel.mjs)"]
    V -->|"Static assets + CSP"| S["Studio Landing & Console (chameleon/build)"]
    V -->|"Same-origin proxy (/v1, /healthz, /openapi.yaml)"| G["Node.js Gateway (Render :10000)"]
    G -->|"Loopback + ephemeral gateway.key (:8788)"| R["Rust / Axum Policy Engine"]
    G -->|"TLS ?sslmode=require (pii_gateway)"| D["Neon PostgreSQL 18 (studio)"]
    R -->|"TLS ?sslmode=require (pii_policy)"| D
```

Keeping `/v1/*`, `/healthz`, and `/openapi.yaml` proxied through the Vercel origin preserves strict `SameSite=Strict` / `__Host-piicasso` session cookies, same-origin CSRF checks, and a single frontend origin (`PIICASSO_ORIGIN`).

For self-hosted deployments, `ops/` replaces Vercel and Render with **Caddy**, **Docker Compose**, an encrypted **Restic** backup worker, and **Prometheus / Grafana / Alertmanager** monitoring.

---

## Policy Evaluation Semantics

Every candidate passed to `POST /v1/policy/evaluate` is normalized with Unicode NFC, held in `Zeroizing` memory, never persisted or logged, and evaluated in order:

| Decision | Code | Condition |
| --- | --- | --- |
| `Block` | `MIN_LENGTH` | Shorter than configured `minimum` (`8–128` characters) |
| `Block` | `BLOCKLIST` | `common` enabled and exact match in the configured blocklist |
| `Review` | `ORG_CONTEXT` | `organization` enabled and case-folded match against configured `terms` |
| `Allow` | `PASS` | Passes all enabled checks |

`POST /v1/policy/preview` runs the same Rust rules against `1–12` non-secret candidates comparing the active revision with a draft rule set (stale revisions return `409`). `POST /v1/simulations` evaluates synthetic fixtures without credentials.

---

## Repository Layout

| Path | Description |
| --- | --- |
| `backend/` | Rust/Axum policy service (`Cargo.toml`, `src/`), Node.js gateway (`gateway.mjs`, `identity.mjs`, `factors.mjs`, `database.mjs`, `runtime.mjs`, `render.mjs`), SQL schema & grants (`schema.sql`, `grants.sql`), `Dockerfile.render`, `openapi.yaml`, and integration/security/OIDC tests |
| `chameleon/` | Vite + React 19 Studio landing page (`index.html`), authenticated console (`console.html`), `src/studio/`, static media, Vitest unit tests, and Playwright browser checks |
| `sdk/` | `@piicasso/sdk` ESM client (`index.js`), TypeScript definitions (`index.d.ts`), and policy helper (`policy.js`) |
| `service/` | Standalone local simulation fixture used by contract tests |
| `ops/` | Self-hosted Docker Compose stack, Caddy config, Restic backup worker, Prometheus/Grafana/Alertmanager configs, cloud runbook (`ops/cloud/`), and Oracle Free Tier pilot runbook (`ops/pilot/`) |
| `render.yaml` | Render Blueprint defining `piicasso-api` (`branch: release/2027.01`, `rootDir: backend`, `Dockerfile.render`) |
| `vercel.mjs` | Programmatic Vercel config building `chameleon/build`, configuring rewrites, and setting security headers + CSP (`font-src 'self' data:;`) |
| `.github/` | `ci.yml`, `codeql.yml`, `studio-release.yml`, and `dependabot.yml` |

> **Legacy history:** Prior Django/Python Piicasso history is archived at tag [`archive/legacy-django`](https://github.com/yokesh-kumar-M/Piicasso/releases/tag/archive/legacy-django) (`de199cf`).

---

## Roles & Access Control

| Role | Read policies & queue | Propose & withdraw own | Approve / reject others | Evaluate candidates | Manage members & invites |
| --- | :---: | :---: | :---: | :---: | :---: |
| **Owner** | Yes | Yes | No | Yes | Yes |
| **Author** | Yes | Yes | No | Yes | No |
| **Reviewer** | Yes | No | Yes | No | No |
| **Viewer** | Yes | No | No | No | No |

- **API keys** (`pii_...`, 30-day expiry) are scoped to one workspace and member as either `policy` (governance only) or `evaluate` (candidate checks only). Membership changes and key revocation take effect immediately.
- **Invitations** are single-use bearer tokens valid for 24 hours; only owners can issue or cancel them.
- **Sessions** use opaque `HttpOnly` cookies (`__Host-piicasso` over HTTPS) with an 8-hour lifetime and 30-minute idle timeout.

---

## Security & Authentication Summary

- **Passwords:** Unicode NFC, minimum `15` characters, salted `scrypt` (`N=131072, r=8, p=1`).
- **TOTP MFA:** 6-digit codes (30s step, `±1` step drift window), replay rejection, AES-256-GCM encryption bound to account ID, 5-minute challenges (max 5 attempts), and 8 single-use 128-bit recovery codes.
- **OpenID Connect / Google Sign-In:**
  - Strict mode (default): requires `amr: ["mfa"]` or a configured `OIDC_MFA_ACR` claim in the signed ID token.
  - App-level MFA mode (`OIDC_APP_MFA=1`): supports providers such as Google (`https://accounts.google.com`) that do not emit `amr=mfa`. Verifies `iss`, `sub`, `nonce`, PKCE S256, and rejects `email_verified: false`, then stores a 5-minute single-use `HttpOnly; SameSite=Lax; Secure` `__Host-piicasso-mfa` cookie (no token in the URL) and redirects to `/console.html?sso=mfa` to fetch the TOTP challenge via CSRF-protected `POST /v1/auth/sso-challenge`. Completing verification issues the session cookie and grants 8 recovery codes on first enrollment.
  - Register callback URI `<FRONTEND_ORIGIN>/v1/auth/callback` at your identity provider (for production: `https://pii-casso.vercel.app/v1/auth/callback`).
- **Database & Edge Hardening:** Fail-closed on database outage, append-only `audit` trigger, CSP restricting scripts/connections to `'self'` with `font-src 'self' data:;` and `img-src 'self' data:;`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `/metrics` returning `404` externally.
- **Controlled Signup:** Local registration defaults **off** in production (`PIICASSO_DISABLE_SIGNUP=1`). Open briefly (`0`) only for supervised account enrollment, then restore `1`.

---

## Deployment Options

| Option | Stack | Guide |
| --- | --- | --- |
| **Managed Cloud Pilot** *(current live setup)* | Vercel (`vercel.mjs`) + Render Docker (`render.yaml`, `backend/Dockerfile.render`) + Neon PostgreSQL 18 | [ops/cloud/README.md](ops/cloud/README.md) |
| **Single-Host Linux Production** | Docker Compose + Caddy TLS + Restic encrypted backups + Prometheus/Grafana/Alertmanager | [ops/README.md](ops/README.md) |
| **Zero-Cost Evaluation VM** | Oracle Cloud Always Free ARM64 VM + Docker Compose + PostgreSQL 17 + OCI Object Storage | [ops/pilot/README.md](ops/pilot/README.md) |

### Environment Variables

#### Backend (Render / Gateway + Policy service)

| Variable | Required | Description |
| --- | :---: | --- |
| `PIICASSO_ORIGIN` | Yes | Exact HTTPS frontend origin, no trailing slash (e.g. `https://pii-casso.vercel.app`) |
| `PIICASSO_GATEWAY_DATABASE_URL` | Yes | `postgresql://pii_gateway:<encoded>@<host>:5432/<db>?sslmode=require` |
| `PIICASSO_POLICY_DATABASE_URL` | Yes | `postgresql://pii_policy:<encoded>@<host>:5432/<db>?sslmode=require` |
| `PIICASSO_MFA_KEY` | Yes | Persistent 32-byte random hex key (`openssl rand -hex 32`) encrypting TOTP seeds |
| `PIICASSO_DISABLE_SIGNUP` | No | `"1"` (default in production) disables local signup; `"0"` opens enrollment |
| `PIICASSO_RPM` | No | Per-process gateway rate limit per minute (default `240`) |
| `PIICASSO_SSO_ONLY` | No | `"1"` disables local password authentication (requires OIDC configured) |
| `OIDC_ISSUER` | OIDC | Exact HTTPS issuer (e.g. `https://accounts.google.com`) |
| `OIDC_CLIENT_ID` | OIDC | OAuth 2.0 Web Client ID |
| `OIDC_CLIENT_SECRET` | OIDC | OAuth 2.0 Client Secret (store only in platform secrets) |
| `OIDC_APP_MFA` | OIDC | `"1"` enforces Piicasso TOTP MFA after OIDC login for providers without `amr=mfa` (such as Google) |
| `OIDC_MFA_ACR` | OIDC | Optional IdP `acr` value accepted as proof of MFA |

#### Frontend (Vercel)

| Variable | Required | Description |
| --- | :---: | --- |
| `PIICASSO_RENDER_ORIGIN` | Yes | Exact Render HTTPS origin without trailing slash (e.g. `https://piicasso-api.onrender.com`) |

> Never put database URLs, `PIICASSO_MFA_KEY`, or `OIDC_CLIENT_SECRET` in Vercel or Vite variables.

---

## Local Development (Windows)

Requires **Node.js 24.2+** and current stable **Rust** (edition `2024`). Start the local development PostgreSQL cluster (port `55436`), policy service, gateway, and Vite dev server in separate PowerShell terminals (see [backend/README.md](backend/README.md) for full details):

```powershell
$bin = "$PWD/.toolchain/pg/node_modules/@embedded-postgres/windows-x64/native/bin"
& "$bin/pg_ctl.exe" start -D "$PWD/.piicasso/pgdata" -l "$PWD/.piicasso/pg.log" -o "-p 55436 -h 127.0.0.1"

./backend/start.ps1

. ./backend/local-env.ps1 gateway
node backend/gateway.mjs

npm --prefix chameleon run dev -- --host 127.0.0.1 --port 3000
```

Open http://127.0.0.1:3000/console.html to register an account, enroll a TOTP authenticator, save the 8 recovery codes, and create a workspace.

---

## SDK Quick Start

Build and install `@piicasso/sdk` (Node.js 24.2+ ESM, TypeScript declarations included):

```sh
cd sdk && npm pack
npm install ./piicasso-sdk-0.5.0.tgz
```

```js
import { Piicasso, PiicassoError } from '@piicasso/sdk'

const client = new Piicasso({
  baseUrl: 'https://pii-casso.vercel.app',
  apiKey: process.env.PIICASSO_API_KEY,
  timeoutMs: 5000,
})

try {
  const verdict = await client.evaluate(candidate)
  console.log(verdict.decision, verdict.code, verdict.version)
} catch (error) {
  if (!(error instanceof PiicassoError)) throw error
  console.error('Evaluation unavailable:', error.status)
}
```

See [sdk/README.md](sdk/README.md) for governance proposals, browser session flows, recovery methods, and authenticated previews.

---

## Verification & CI

Run the full local suite against a disposable loopback PostgreSQL test database (`PIICASSO_TEST_DATABASE_URL` ending in `?sslmode=disable`):

```sh
cargo build --locked --manifest-path backend/Cargo.toml
cargo test --locked --manifest-path backend/Cargo.toml
(cd sdk && npm pack)
node --test backend/*.test.mjs service/server.test.mjs
npm --prefix chameleon run build
npm --prefix chameleon test
```

Interactive end-to-end verification against an isolated database:

```sh
node backend/studio-check.mjs          # jsdom + real Rust/gateway/PostgreSQL
node backend/studio-check.mjs --chrome # Playwright against Google Chrome
```

### GitHub Workflows

- **[ci.yml](.github/workflows/ci.yml)** — Whitespace check, `chameleon` Vite build, `ops/Dockerfile` edge image build, Rust build/tests, SDK pack, and PostgreSQL-backed gateway/OIDC/security/integration tests (`studio-postgres`).
- **[codeql.yml](.github/workflows/codeql.yml)** — Security & quality CodeQL analysis for JavaScript/TypeScript on `main` and weekly schedule.
- **[studio-release.yml](.github/workflows/studio-release.yml)** — Full 4-image Docker Compose qualification, TLS + encrypted Restic restore drill (`ops/ci/smoke.sh`), and digest-pinned GHCR publishing on `studio-v*` tags.

---

## Documentation

- [Backend, identity, recovery & local Windows guide](backend/README.md)
- [Cloud deployment (Vercel, Render & Neon)](ops/cloud/README.md)
- [Operations, Docker Compose, backups & monitoring](ops/README.md)
- [Zero-cost Oracle Cloud pilot VM](ops/pilot/README.md)
- [SDK usage & examples](sdk/README.md)
- [OpenAPI 3.1 specification](backend/openapi.yaml)

---

## License

Licensed under the [Apache License, Version 2.0](LICENSE).
