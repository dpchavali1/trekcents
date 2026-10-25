#!/bin/sh
# Starts a local Worker (fresh D1/R2 state) and runs the two-device scenario against it.
set -e
cd "$(dirname "$0")/.."
PORT=8799
STATE=$(mktemp -d)
(cd worker && pnpm exec wrangler d1 migrations apply trekcents --local --persist-to "$STATE" >/dev/null &&
  RECEIPT_SECRET=e2e JWT_SECRET=e2e-secret exec pnpm exec wrangler dev --local --port $PORT --persist-to "$STATE" \
    --var JWT_SECRET:e2e-secret --var RECEIPT_SECRET:e2e) >"$STATE/wrangler.log" 2>&1 &
PID=$!
cleanup() {
  # A child may already have exited; cleanup must preserve Jest's exit status.
  pkill -P "$PID" 2>/dev/null || true
  kill "$PID" 2>/dev/null || true
  rm -rf "$STATE"
}
trap cleanup EXIT
for i in $(seq 1 60); do curl -s -o /dev/null "http://127.0.0.1:$PORT/v1/me" && break; sleep 1; done
E2E_API_URL="http://127.0.0.1:$PORT" pnpm exec jest -c jest.e2e.config.js --forceExit --verbose "$@"
