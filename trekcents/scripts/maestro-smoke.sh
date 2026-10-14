#!/usr/bin/env bash
# Runs tests/maestro/smoke.yaml on the booted iOS Simulator, starting from a fresh cloud identity.
# Install a STAGING build first (the flow creates a cloud group):
#   scripts/build-ios.sh simulator --api-url https://staging.monisplit.com --install
# Needs Maestro: brew install mobile-dev-inc/tap/maestro
set -euo pipefail
cd "$(dirname "$0")/.."

APP=ios/build/Build/Products/Release-iphonesimulator/MoniSplit.app
if [ -f "$APP/main.jsbundle" ] && ! grep -aq 'staging.monisplit.com' "$APP/main.jsbundle"; then
  echo "The last simulator build is not a staging build; the smoke test would write to production." >&2
  exit 1
fi

UDID=$(xcrun simctl list devices booted | grep -oE '[0-9A-F-]{36}' | head -1)
[ -n "$UDID" ] || { echo "No booted simulator: xcrun simctl boot <udid>" >&2; exit 1; }

# clearState wipes app data but not the Keychain, where the app keeps its cloud identity.
xcrun simctl keychain "$UDID" reset
MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true \
  maestro --device "$UDID" test tests/maestro/smoke.yaml "$@"
