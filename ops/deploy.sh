#!/usr/bin/env bash
# Install each tested release as a separate directory. Run from a protected Linux runner.
set -euo pipefail
cd "$(dirname "$0")/.."
base=/opt/piicasso
[[ "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ ]]
[[ -f "$base/host.env" ]]
release="$base/releases/$GITHUB_SHA-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
mkdir -p "$release"
cp -R ops "$release/"
cp images.env "$release/"
for image in EDGE GATEWAY POLICY BACKUP; do
 grep -Eq "^${image}_IMAGE=ghcr.io/[a-z0-9./_-]+@sha256:[0-9a-f]{64}$" "$release/images.env"
done
unset EDGE_IMAGE GATEWAY_IMAGE POLICY_IMAGE BACKUP_IMAGE TLS_MODE
launch() {
 local dir="$1"
 local stack=(docker compose -p piicasso --env-file "$base/host.env" --env-file "$dir/images.env" -f "$dir/ops/compose.yml")
 if [[ -f "$base/use-oidc" ]]; then stack+=(-f "$dir/ops/oidc.yml"); fi
 "${stack[@]}" config -q || return 1
 "${stack[@]}" pull || return 1
 "${stack[@]}" up --no-build -d --wait --wait-timeout 180 --force-recreate || return 1
 curl --fail --silent --show-error --max-time 10 --retry 5 --retry-all-errors "https://$PUBLIC_HOST/healthz" | grep -q piicasso || return 1
 curl --fail --silent --show-error --max-time 10 "https://$PUBLIC_HOST/console.html" | grep -q 'Policy Studio' || return 1
}
PUBLIC_HOST=$(sed -n 's/^STUDIO_HOST=//p' "$base/host.env")
[[ "$PUBLIC_HOST" =~ ^[A-Za-z0-9.-]+$ ]]
if grep -Eq '^TLS_MODE=.+|^PRUNE=1' "$base/host.env"; then echo "Use public TLS and separate retention maintenance for CD" >&2; exit 1; fi
if launch "$release"; then
 ln -sfn "$release" "$base/current"
else
 echo 'Deployment failed' >&2
 if [[ -L "$base/current" ]]; then
  echo 'Restoring previous application images and configuration' >&2
  launch "$(readlink -f "$base/current")" || echo 'Rollback needs operator attention' >&2
 fi
 exit 1
fi
