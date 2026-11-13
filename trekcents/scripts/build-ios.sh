#!/usr/bin/env bash
# Local iOS build with Xcode only: no Expo CLI, no Metro, no `expo prebuild`. ios/ is committed and
# hand-maintained. The JS bundle is embedded by the Release configuration.
#
# Usage: scripts/build-ios.sh [simulator|device] [--api-url URL] [--install]
#   simulator (default)  builds for the iOS Simulator; --install also installs and launches it on the
#                        booted simulator (boot one with `xcrun simctl boot <udid>` first).
#   --api-url URL        baked in at bundle time as EXPO_PUBLIC_API_URL (default https://monisplit.com).
set -euo pipefail

TARGET=simulator; API_URL="https://monisplit.com"; INSTALL=0
while [ $# -gt 0 ]; do
  case "$1" in
    simulator|device) TARGET="$1" ;;
    --api-url) API_URL="${2:?--api-url needs a value}"; shift ;;
    --install) INSTALL=1 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

cd "$(dirname "$0")/../ios"
SDK=iphonesimulator; DEST='generic/platform=iOS Simulator'
[ "$TARGET" = device ] && { SDK=iphoneos; DEST='generic/platform=iOS'; }
OUT="$PWD/build"

# Re-run pod install when Pods/ is missing, out of step with Podfile.lock, or older than the JS dependencies
# (a dependency upgrade changes node_modules/*/ios podspecs without touching either Pods lockfile), or when the
# React Native codegen output that pod install writes into build/generated is gone (e.g. build/ deleted to free space).
if [ ! -d Pods ] || [ ! -d build/generated/ios ] || ! diff -q Podfile.lock Pods/Manifest.lock >/dev/null 2>&1 || [ ../pnpm-lock.yaml -nt Pods/Manifest.lock ]; then pod install; fi
LOG="$OUT/xcodebuild.log"; mkdir -p "$OUT"
if ! EXPO_PUBLIC_API_URL="$API_URL" xcodebuild -workspace MoniSplit.xcworkspace -scheme MoniSplit \
  -configuration Release -sdk "$SDK" -destination "$DEST" -derivedDataPath "$OUT" build >"$LOG" 2>&1; then
  grep -E 'error:' "$LOG" | sort -u | head -n 30 >&2 || true
  echo "iOS build failed; full log: $LOG" >&2
  exit 1
fi
tail -n 5 "$LOG"

APP="$OUT/Build/Products/Release-$SDK/MoniSplit.app"
echo "Built: $APP"
if [ "$INSTALL" -eq 1 ] && [ "$TARGET" = simulator ]; then
  xcrun simctl install booted "$APP"
  xcrun simctl launch booted "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Info.plist")"
fi
