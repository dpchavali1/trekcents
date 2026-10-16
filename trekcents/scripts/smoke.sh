#!/bin/sh
# Smoke test for a deployed Worker: register, createGroup, changes feed.
# Usage: scripts/smoke.sh https://monisplit.com
# Production runs with REQUIRE_SIGN_IN=on (identity 2.6), so there a fresh device-only account must be refused with
# SIGN_IN_REQUIRED: that proves the check is on and leaves no group behind. A script can't receive an email code, so
# the full create + feed path is checked on other environments only. If staging turns REQUIRE_SIGN_IN on, this fails
# there until it is listed below.
set -e
API="${1:?usage: smoke.sh <worker url>}"
J='Content-Type: application/json'
C=$(curl -sf "$API/v1/config")
ENVIRONMENT=$(echo "$C" | sed -n 's/.*"environment":"\([^"]*\)".*/\1/p')
[ -n "$ENVIRONMENT" ] || { echo "config failed: $C"; exit 1; }
R=$(curl -sf -X POST "$API/v1/auth/register" -H "$J" -d '{}')
TOKEN=$(echo "$R" | sed -n 's/.*"accessToken":"\([^"]*\)".*/\1/p')
[ -n "$TOKEN" ] || { echo "register failed: $R"; exit 1; }
G="smoke-$(date +%s)"
BODY="{\"operationId\":\"op-$G\",\"groupId\":\"$G\",\"name\":\"Smoke\",\"groupCurrencyCode\":\"INR\",\"accountingTimeZone\":\"Asia/Kolkata\",\"accountingStartDate\":\"2026-11-01\",\"participants\":[{\"participantId\":\"pA\",\"displayName\":\"A\"}],\"creatorParticipantId\":\"pA\"}"
OUT=$(mktemp)
trap 'rm -f "$OUT"' EXIT
STATUS=$(curl -s -o "$OUT" -w '%{http_code}' -X POST "$API/v1/call/v2CreateGroup" -H "$J" -H "Authorization: Bearer $TOKEN" -d "$BODY")
case "$ENVIRONMENT" in
  production)
    [ "$STATUS" = 412 ] && grep -q SIGN_IN_REQUIRED "$OUT" || { echo "expected SIGN_IN_REQUIRED from createGroup, got $STATUS: $(cat "$OUT")"; exit 1; }
    echo "smoke ok: $API ($ENVIRONMENT; device-only createGroup refused with SIGN_IN_REQUIRED)"
    ;;
  *)
    [ "$STATUS" = 200 ] || { echo "createGroup failed ($STATUS): $(cat "$OUT")"; exit 1; }
    F=$(curl -sf "$API/v1/groups/$G/changes?since=0" -H "Authorization: Bearer $TOKEN")
    echo "$F" | grep -q '"entityType":"group"' || { echo "feed missing group: $F"; exit 1; }
    echo "smoke ok: $API ($ENVIRONMENT; $G)"
    ;;
esac
