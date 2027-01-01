# PIIcasso Studio

Self-hosted password policy management, review workflow, and evaluation API (0.5).

## Repository layout

- `backend/` — Rust (Axum) policy service, Node.js gateway, PostgreSQL schema/grants, OpenAPI spec (`backend/openapi.yaml`), and tests
- `chameleon/` — Vite/React Studio landing page (`index.html`) and console (`console.html`)
- `sdk/` — `@piicasso/sdk` client package (`piicasso-sdk-0.5.0.tgz`) and TypeScript declarations
- `service/` — Standalone local simulation API fixture used in contract tests
- `ops/` — Single-host Linux Docker Compose deployment, Caddy edge config, encrypted Restic backup worker, Prometheus/Grafana/Alertmanager stack, and CI smoke/restore drill

## Documentation

- [Backend & local Windows development](backend/README.md)
- [Operations, backups & deployment](ops/README.md)
- [SDK usage](sdk/README.md)
- [API specification](backend/openapi.yaml)
