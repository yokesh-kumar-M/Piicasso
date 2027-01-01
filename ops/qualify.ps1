# Stage only build inputs so Docker never traverses the WSL disk or Windows dependency trees.
$ErrorActionPreference = 'Stop'
Push-Location "$PSScriptRoot/.."
try {
    $script = @'
set -euo pipefail
for n in {1..30}; do
  if docker info >/dev/null 2>&1; then break; fi
  sleep 1
done
docker version --format '{{.Server.Version}}'
docker compose version
dir=$(mktemp -d /root/piicasso-qualification.XXXXXXXX)
trap 'rm -rf -- "$dir"' EXIT
tar -cf - ops/*.sh ops/*.sql ops/*.yml ops/Caddyfile ops/Dockerfile* ops/dashboard.json ops/ci ops/grafana ops/monitor \
 backend/src backend/Cargo.* backend/package*.json backend/*.mjs backend/*.sql backend/openapi.yaml \
 sdk/*.js sdk/package.json chameleon/package*.json chameleon/*.html chameleon/vite.config.js chameleon/src chameleon/public |
 tar -xf - -C "$dir"
cd "$dir"
export STUDIO_HOST=studio.test COMPOSE_PARALLEL_LIMIT=2
docker compose -f ops/compose.yml build edge policy gateway backup
bash ops/ci/smoke.sh
'@
    wsl.exe -d Piicasso-Docker -u root --exec bash -ec $script.Replace("`r","")
    if ($LASTEXITCODE) { throw "Docker qualification failed ($LASTEXITCODE)" }
} finally {
    Pop-Location
}
