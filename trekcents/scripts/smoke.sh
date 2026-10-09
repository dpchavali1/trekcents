#!/bin/sh
# Smoke test for a deployed Worker: register, createGroup, changes feed.
# Usage: scripts/smoke.sh https://trekcents-api.<account>.workers.dev
set -e
API="${1:?usage: smoke.sh <worker url>}"
J='Content-Type: application/json'
R=$(curl -sf -X POST "$API/v1/auth/register" -H "$J" -d '{}')
TOKEN=$(echo "$R" | sed -n 's/.*"accessToken":"\([^"]*\)".*/\1/p')
[ -n "$TOKEN" ] || { echo "register failed: $R"; exit 1; }
G="smoke-$(date +%s)"
curl -sf -X POST "$API/v1/call/v2CreateGroup" -H "$J" -H "Authorization: Bearer $TOKEN" -d "{\"operationId\":\"op-$G\",\"groupId\":\"$G\",\"name\":\"Smoke\",\"groupCurrencyCode\":\"INR\",\"accountingTimeZone\":\"Asia/Kolkata\",\"accountingStartDate\":\"2026-11-01\",\"participants\":[{\"participantId\":\"pA\",\"displayName\":\"A\"}],\"creatorParticipantId\":\"pA\"}" >/dev/null
F=$(curl -sf "$API/v1/groups/$G/changes?since=0" -H "Authorization: Bearer $TOKEN")
echo "$F" | grep -q '"entityType":"group"' || { echo "feed missing group: $F"; exit 1; }
echo "smoke ok: $API ($G)"
