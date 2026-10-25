#!/usr/bin/env bash
# Manual deploy of the admin console Worker (ADR-005): migrations -> wrangler deploy.
#
# Usage:  scripts/deploy-admin.sh staging|production [--yes]
#
# Refuses while wrangler.admin.toml still has REPLACE_ placeholders (Access team/AUD not filled in), because the Worker
# fails closed without them. Production needs the same successful-CI check as scripts/deploy.sh.
set -euo pipefail

ENV_NAME="${1:-}"; shift || true
YES=0
for a in "$@"; do
  case "$a" in --yes|-y) YES=1 ;; *) echo "unknown option: $a" >&2; exit 2 ;; esac
done
case "$ENV_NAME" in
  staging)    DB="trekcents-staging"; WRANGLER_ENV=(--env staging) ;;
  production) DB="trekcents";         WRANGLER_ENV=(--env "") ;;
  *) echo "usage: scripts/deploy-admin.sh staging|production [--yes]" >&2; exit 2 ;;
esac

cd "$(dirname "$0")/.."
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then echo "Uncommitted changes in tracked files." >&2; exit 1; fi
if grep -q 'REPLACE_' worker/wrangler.admin.toml; then
  echo "worker/wrangler.admin.toml still has REPLACE_ placeholders (Access team domain / AUD). See the OWNER notes at its top." >&2; exit 1
fi
if [ "$ENV_NAME" = production ]; then
  [ "$(git rev-parse --abbrev-ref HEAD)" = main ] || { echo "Production deploys must be from 'main'." >&2; exit 1; }
  if [ "${ALLOW_UNVERIFIED_CI:-0}" != 1 ]; then
    command -v gh >/dev/null || { echo "gh CLI is required to verify CI (or set ALLOW_UNVERIFIED_CI=1)." >&2; exit 1; }
    R="$(gh run list --workflow ci.yml --commit "$(git rev-parse HEAD)" --limit 1 --json status,conclusion --jq '.[0] | "\(.status)/\(.conclusion)"' 2>/dev/null || true)"
    [ "$R" = "completed/success" ] || { echo "CI for this commit is '${R:-not found}', not completed/success." >&2; exit 1; }
  fi
  if [ "$YES" -ne 1 ]; then
    read -r -p "Deploy admin $(git rev-parse --short HEAD) to PRODUCTION? [y/N] " ans
    [ "$ans" = y ] || [ "$ans" = Y ] || { echo "Aborted."; exit 1; }
  fi
fi
( cd worker && pnpm exec wrangler whoami ) >/dev/null 2>&1 || { echo "Not logged in to Cloudflare. Run: (cd worker && pnpm exec wrangler login)" >&2; exit 1; }

pnpm install --frozen-lockfile -C worker
pnpm -C worker run typecheck
pnpm -C worker test
( cd worker && pnpm exec wrangler d1 migrations apply "$DB" "${WRANGLER_ENV[@]}" --remote )
( cd worker && pnpm exec wrangler deploy -c wrangler.admin.toml "${WRANGLER_ENV[@]}" )
echo "Deployed admin ($ENV_NAME). Sign in once to bind your Google account to your seeded admin_users row."
