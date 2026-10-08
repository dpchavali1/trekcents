# ADR-001: Offline storage, sync and auth persistence

**Status:** Proposed (needs owner approval) · **Date:** 2026-10-08 · **Spec:** 6.1–6.4, 7.2, 8.1

## Context
The Firebase JS SDK on React Native has no persistent Firestore cache, and V1's `withTimeout()` reports unsaved writes as "will sync". V2 must survive app kill with no lost or duplicated expenses (TC-SYNC-001).

## Decision
1. **Keep the Firebase JS SDK** (`firebase@13`) for Auth, Firestore listeners and callable functions.
2. **`expo-sqlite`** (SDK 57) is the on-device store: cached entities, drafts, `receipt_local`, `sync_outbox`, `sync_state`. Schema migrations use `PRAGMA user_version`.
3. Every user-visible mutation and its outbox row are written in **one `withExclusiveTransactionAsync`** call. (`withTransactionAsync` is not used for outbox writes because other async queries can interleave with it.)
4. Outbox rows carry `clientOperationId` (UUID v4 from a CSPRNG), `localSequence`, entity, op type, payload, content hash, state (`LOCAL_SAVED → PENDING_UPLOAD → SYNCING → SYNCED | NEEDS_ATTENTION`) and are scoped to the signed-in `uid`.
5. A foreground sync worker replays rows in `localSequence` order through **idempotent callable functions** that dedupe on `operationId` (ADR-004, spec 6.2). Retries use bounded exponential backoff with jitter. No background-delivery promise.
6. UI reads only from SQLite. Firestore listeners upsert server state into SQLite; pending outbox rows overlay it.
7. **Auth:** `initializeAuth(app, { persistence: getReactNativePersistence(AsyncStorage) })` from `firebase/auth`. Verified in `node_modules`: `@firebase/auth@1.13.7` exports it through its `react-native` package-exports condition. TypeScript resolves the web types by default, so T05 adds `"customConditions": ["react-native"]` (or a typed shim) in `tsconfig.json`. A restart test covers AT-039.

## Alternatives rejected
- **React Native Firebase (native SDK):** gives native Firestore persistence and Storage uploads. But idempotent server commands and conflict handling are still required, it swaps the whole SDK, and it adds native config. Revisit only if the ADR-003 upload proof of concept fails.
- **AsyncStorage as the queue:** has no transactions and doesn't scale to 1,000 expenses.
- **Firestore web persistence (IndexedDB):** not available on React Native.

## Consequences
- Requires a development build (expo-sqlite is in Expo Go, but the release path is EAS builds anyway).
- Two sources of truth to reconcile, handled by the revision protocol in ADR-004.
- Not proven on-device until the T04 kill/relaunch tests run on Android and iOS.
