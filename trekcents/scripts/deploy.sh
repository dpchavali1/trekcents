#!/usr/bin/env bash
# Manual deploy of MoniSplit (web app + API, one Cloudflare Worker).
#
# Usage:  scripts/deploy.sh staging|production [--skip-checks] [--yes]
#
# Steps: checks -> build web -> D1 migrations -> wrangler deploy -> smoke test.
# Production refuses a commit without a successful GitHub Actions run (ALLOW_UNVERIFIED_CI=1 overrides).
# Stops on the first failure. Requires: `pnpm exec wrangler login` (in worker/) once (or CLOUDFLARE_API_TOKEN set).
set -euo pipefail

ENV_NAME="${1:-}"; shift || true
SKIP_CHECKS=0; YES=0
for a in "$@"; do
  case "$a" in
    --skip-checks) SKIP_CHECKS=1 ;;
    --yes|-y) YES=1 ;;
    *) echo "unknown option: $a" >&2; exit 2 ;;
  esac
done

case "$ENV_NAME" in
  staging)
    URL="https://staging.monisplit.com"; DB="trekcents-staging"; WRANGLER_ENV=(--env staging)
    # Staging intentionally exercises the schema-changing high-value features. A caller can override this list.
    export EXPO_PUBLIC_FEATURES="${EXPO_PUBLIC_FEATURES:-advancedSplits,multiplePayers,receiptItemization,recurringExpenses,splitwiseImport,settlementRequests}"
    ;;
  production)
    URL="https://monisplit.com"; DB="trekcents"; WRANGLER_ENV=(--env "")  # explicit top-level env silences wrangler's warning
    ;;
  *) echo "usage: scripts/deploy.sh staging|production [--skip-checks] [--yes]" >&2; exit 2 ;;
esac

cd "$(dirname "$0")/.."   # repo's app folder (the one with package.json)
ROOT="$PWD"

step() { printf '\n==> %s\n' "$*"; }

# --- preflight -------------------------------------------------------------
step "Preflight ($ENV_NAME -> $URL)"
# Same Node as CI (.nvmrc); the minimum comes from "engines.node" (">=X.Y") in package.json.
node -e '
  const want = require("./package.json").engines.node.replace(/^>=\s*/, "").split(".").map(Number);
  const have = process.versions.node.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((have[i] || 0) !== (want[i] || 0)) process.exit((have[i] || 0) > (want[i] || 0) ? 0 : 1);
' || { echo "Node $(node -v) is too old; this repo needs $(node -p 'require("./package.json").engines.node'). Run: nvm use" >&2; exit 1; }
# nvm keeps global tools per Node version, so switching Node can leave pnpm behind; without this check the
# Cloudflare login check below fails and wrongly reports "Not logged in".
command -v pnpm >/dev/null || { echo "pnpm not found for Node $(node -v). Run: corepack enable pnpm (installs the version pinned in packageManager)" >&2; exit 1; }
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "Uncommitted changes in tracked files. Commit or stash first." >&2; exit 1
fi
if [ "$ENV_NAME" = production ] && [ "$BRANCH" != main ]; then
  echo "Production deploys must be from 'main' (you are on '$BRANCH')." >&2; exit 1
fi
# main has no branch protection on this plan, so this is the substitute: production only ships a commit whose CI run passed.
if [ "$ENV_NAME" = production ] && [ "${ALLOW_UNVERIFIED_CI:-0}" != 1 ]; then
  command -v gh >/dev/null || { echo "gh CLI is required to verify CI (or set ALLOW_UNVERIFIED_CI=1)." >&2; exit 1; }
  SHA="$(git rev-parse HEAD)"
  CI_RESULT="$(gh run list --workflow ci.yml --commit "$SHA" --limit 1 --json status,conclusion --jq '.[0] | "\(.status)/\(.conclusion)"' 2>/dev/null || true)"
  if [ "$CI_RESULT" != "completed/success" ]; then
    echo "CI for $(git rev-parse --short HEAD) is '${CI_RESULT:-not found (push the commit?)}', not completed/success. Fix CI first (override: ALLOW_UNVERIFIED_CI=1)." >&2; exit 1
  fi
fi
if grep -q 'REPLACE_WITH_STAGING_D1_ID' worker/wrangler.toml && [ "$ENV_NAME" = staging ]; then
  echo "Staging D1 id not set in worker/wrangler.toml. Run: (cd worker && pnpm exec wrangler d1 create trekcents-staging)" >&2; exit 1
fi
( cd worker && pnpm exec wrangler whoami ) >/dev/null 2>&1 || { echo "Not logged in to Cloudflare. Run: (cd worker && pnpm exec wrangler login)" >&2; exit 1; }

if [ "$ENV_NAME" = production ] && [ "$YES" -ne 1 ]; then
  read -r -p "Deploy $(git rev-parse --short HEAD) ($BRANCH) to PRODUCTION $URL? [y/N] " ans
  [ "$ans" = y ] || [ "$ans" = Y ] || { echo "Aborted."; exit 1; }
fi

# --- install + checks ------------------------------------------------------
step "Install dependencies"
# Gradle compiles React Native's plugin inside node_modules; reinstalling under a running build
# would leave node_modules half-replaced under the build.
if pgrep -f 'GradleWrapperMain|gradlew' >/dev/null; then
  echo "An Android build is running. Wait for scripts/build-android.sh to finish, then re-run." >&2
  exit 1
fi
[ -x android/gradlew ] && (cd android && ./gradlew --stop >/dev/null 2>&1 || true)
pnpm install --frozen-lockfile
pnpm install --frozen-lockfile -C worker
pnpm install --frozen-lockfile -C web

if [ "$SKIP_CHECKS" -ne 1 ]; then
  step "Typecheck + tests"
  # Tests assert the default (production) flags; the staging feature list applies to the web build only.
  pnpm run typecheck
  env -u EXPO_PUBLIC_FEATURES pnpm test
  pnpm -C worker run typecheck
  env -u EXPO_PUBLIC_FEATURES pnpm -C worker test
  pnpm -C web run typecheck
  env -u EXPO_PUBLIC_FEATURES pnpm -C web test
else
  echo "(checks skipped)"
fi

# --- build web (served by the Worker as static assets) ---------------------
step "Build web"
pnpm -C web run build

# --- database + worker -----------------------------------------------------
step "Back up $DB before migrating"
# Migrations are forward-only; this dump is the way back. Restore: docs/RUNBOOK_BACKUP_ROLLBACK.md.
mkdir -p "$ROOT/backups"
BACKUP="$ROOT/backups/$DB-$(date -u +%Y%m%dT%H%M%SZ).sql"
( cd worker && pnpm exec wrangler d1 export "$DB" "${WRANGLER_ENV[@]}" --remote --output "$BACKUP" )
[ -s "$BACKUP" ] || { echo "backup is empty: $BACKUP" >&2; exit 1; }
echo "backup: $BACKUP"

step "Apply D1 migrations to $DB"
( cd worker && pnpm exec wrangler d1 migrations apply "$DB" "${WRANGLER_ENV[@]}" --remote )

step "Deploy Worker"
( cd worker && pnpm exec wrangler deploy "${WRANGLER_ENV[@]}" )

# --- verify ----------------------------------------------------------------
step "Smoke test $URL"
# Custom-domain DNS/certs can take a minute on the very first deploy.
for i in 1 2 3 4 5 6; do
  if curl -fsS -o /dev/null "$URL/"; then break; fi
  echo "waiting for $URL ... ($i/6)"; sleep 10
done
# Read the page into a variable first: `curl | grep -q` can fail under pipefail when grep exits early (curl exit 23).
JOIN_PAGE="$(curl -fsS "$URL/join/AAAAAAAAAAAAAAAAAAAAAA")" || { echo "join page request failed" >&2; exit 1; }
case "$JOIN_PAGE" in *MoniSplit*) ;; *) echo "join page does not mention MoniSplit" >&2; exit 1 ;; esac
sh "$ROOT/scripts/smoke.sh" "$URL"

step "Done: $URL"
