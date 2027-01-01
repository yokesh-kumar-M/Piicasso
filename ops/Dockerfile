# syntax=docker/dockerfile:1
FROM rust:1-bookworm AS compile
WORKDIR /src
COPY backend/Cargo.toml backend/Cargo.lock ./
COPY backend/src ./src
RUN cargo build --locked --release

FROM debian:bookworm-slim AS policy
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libssl3 curl && rm -rf /var/lib/apt/lists/*
COPY --from=compile /src/target/release/piicasso /usr/local/bin/piicasso
USER 10001:10001
ENV PIICASSO_DATA=/tmp/state NODE_ENV=production
ENTRYPOINT ["/usr/local/bin/piicasso"]

FROM node:24-bookworm-slim AS gateway
WORKDIR /app
COPY backend/package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY backend/gateway.mjs backend/runtime.mjs backend/identity.mjs backend/database.mjs backend/factors.mjs backend/schema.sql backend/openapi.yaml ./
ENV NODE_ENV=production
USER 10001:10001
CMD ["node","gateway.mjs"]

FROM node:24-bookworm-slim AS assets
WORKDIR /src/chameleon
COPY chameleon/package*.json ./
RUN npm ci --no-audit --no-fund
COPY sdk/ ../sdk/
COPY chameleon/ ./
RUN npm run build && test -s build/console.html

FROM caddy:2-alpine AS edge
RUN mkdir -p /data /config && chown -R 10001:10001 /data /config && (setcap -r /usr/bin/caddy || test -z "$(getcap /usr/bin/caddy)")
COPY --from=assets /src/chameleon/build/ /srv/
COPY ops/Caddyfile /etc/caddy/Caddyfile
USER 10001:10001
CMD ["caddy","run","--config","/etc/caddy/Caddyfile","--adapter","caddyfile"]

FROM postgres:18-alpine AS backup
RUN apk add --no-cache bash restic ca-certificates && mkdir -p /status && chown 10001:10001 /status
COPY --chmod=0555 ops/backup.sh /backup.sh
USER 10001:10001
ENTRYPOINT ["/bin/bash","/backup.sh"]
CMD ["schedule"]
