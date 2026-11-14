#!/usr/bin/env bash
# Local Android release build with Gradle: no cloud service, no Expo account.
# android/ is generated (not committed); prebuild refreshes it from app.json and plugins/ each run,
# so versionCode and signing changes in app.json always reach the build.
#
# Usage: scripts/build-android.sh [apk|aab] [--api-url URL] [--install]
#   apk (default)  installable release APK for testers (upload key if configured, else debug key)
#   aab            Play Store App Bundle; refuses to build without the upload key. Bumps app.json first:
#                  android.versionCode +1 and the patch of `version` +1 (1.0.3 -> 1.0.4). Commit that change.
#   --api-url URL  baked in at bundle time as EXPO_PUBLIC_API_URL (default https://monisplit.com)
#   --install      adb install -r the APK on the connected device
#
# Upload key: set MONISPLIT_UPLOAD_STORE_FILE, MONISPLIT_UPLOAD_STORE_PASSWORD,
# MONISPLIT_UPLOAD_KEY_ALIAS and MONISPLIT_UPLOAD_KEY_PASSWORD in ~/.gradle/gradle.properties.
# See PUBLISHING.md.
set -euo pipefail

KIND=apk; API_URL="https://monisplit.com"; INSTALL=0
while [ $# -gt 0 ]; do
  case "$1" in
    apk|aab) KIND="$1" ;;
    --api-url) API_URL="${2:?--api-url needs a value}"; shift ;;
    --install) INSTALL=1 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
cd "$(dirname "$0")/.."

has_upload_key() {
  [ -n "${ORG_GRADLE_PROJECT_MONISPLIT_UPLOAD_STORE_FILE:-}" ] ||
    grep -q '^MONISPLIT_UPLOAD_STORE_FILE=' "${GRADLE_USER_HOME:-$HOME/.gradle}/gradle.properties" 2>/dev/null
}
if [ "$KIND" = aab ] && ! has_upload_key; then
  echo "No upload key configured (MONISPLIT_UPLOAD_STORE_FILE); Play rejects debug-signed bundles. See PUBLISHING.md." >&2
  exit 1
fi
has_upload_key || echo "warning: no upload key configured; signing the APK with the debug key" >&2

# Gradle compiles React Native's plugin inside node_modules, so a concurrent `pnpm install` (scripts/deploy.sh) or a
# half-deleted node_modules breaks the build with confusing Kotlin errors. Check first, and say what to do.
if pgrep -f 'gradle-wrapper.jar|GradleWrapperMain' >/dev/null; then
  echo "Another Gradle build is running. Wait for it to finish, then re-run." >&2
  exit 1
fi
if [ ! -f node_modules/expo/package.json ]; then
  echo "node_modules is missing or incomplete. Stopping Gradle daemons and running pnpm install." >&2
  [ -x android/gradlew ] && (cd android && ./gradlew --stop >/dev/null 2>&1 || true)
  pnpm install --frozen-lockfile >/dev/null
  [ -f node_modules/expo/package.json ] || { echo "pnpm install did not restore node_modules; fix that and re-run." >&2; exit 1; }
fi

# Every AAB gets a new version: versionCode +1 (Play rejects a reused code) and the patch of `version` +1, so the
# server's MIN_APP_VERSION can tell builds apart and force old ones to update. app.json is changed in place; commit it.
if [ "$KIND" = aab ]; then
  BUMPED=$(node -e '
    const fs = require("fs"); const p = "app.json"; const j = JSON.parse(fs.readFileSync(p, "utf8")); const e = j.expo;
    const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(e.version);
    if (!m || !Number.isInteger(e.android.versionCode)) { console.error("app.json version/versionCode unreadable"); process.exit(1); }
    const version = `${m[1]}.${m[2]}.${Number(m[3]) + 1}`, code = e.android.versionCode + 1;
    // Only these two values change, so the rest of app.json keeps its formatting.
    const text = fs.readFileSync(p, "utf8")
      .replace(`"version": "${e.version}"`, `"version": "${version}"`)
      .replace(/"versionCode": \d+/, `"versionCode": ${code}`);
    const out = JSON.parse(text).expo;
    if (out.version !== version || out.android.versionCode !== code) { console.error("app.json bump failed"); process.exit(1); }
    fs.writeFileSync(p, text); e.version = version; e.android.versionCode = code;
    console.log(`${e.version} (versionCode ${e.android.versionCode})`);')
  echo "Version bumped in app.json: $BUMPED"
fi

EXPO_NO_GIT_STATUS=1 pnpm exec expo prebuild --platform android --no-install >/dev/null

cd android
TASK=":app:assembleRelease"; OUT="app/build/outputs/apk/release/app-release.apk"
[ "$KIND" = aab ] && { TASK=":app:bundleRelease"; OUT="app/build/outputs/bundle/release/app-release.aab"; }
EXPO_PUBLIC_API_URL="$API_URL" ./gradlew "$TASK" --max-workers=2 \
  -PreactNativeArchitectures=arm64-v8a,armeabi-v7a -x lint -x test | tail -n 5

echo "Built: $PWD/$OUT"
shasum -a 256 "$OUT"
if [ "$KIND" = aab ]; then
  echo "This AAB is $BUMPED. Commit the app.json bump to main before the next build, or the next AAB repeats it."
fi
if [ "$INSTALL" -eq 1 ] && [ "$KIND" = apk ]; then
  adb install -r "$OUT"
fi
