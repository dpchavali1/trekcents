# ADR-003: Receipt upload transport

**Status:** Accepted by owner 2026-10-08 (deployment still blocked on Blaze, owner gate 1) · **Date:** 2026-10-08 · **Spec:** 7.1

## Context
The Firebase JS SDK does not support Cloud Storage uploads on React Native. V1 stores base64 JPEGs inside Firestore documents. That is close to the 1 MiB limit and is readable by anyone who has the group code.

## Decision
1. **Local copy first:** on pick, the image is resized and compressed (`expo-image-manipulator`; EXIF is not carried over by re-encoding), capped at 5 MB, then **copied into `Paths.document`** with `expo-file-system`'s `File.copy`. Only then is the expense reported as saved on the phone.
2. **Metadata:** the outbox gets a `receipt_local` row, and Firestore gets `v2groups/{g}/receipts/{r}` with `status: PENDING`.
3. **Signed URL:** the callable `issueReceiptUpload({groupId, receiptId, sha256, byteSize})` checks the caller's editor/owner access and rate limits. It then returns a **V4 signed PUT URL** for exactly one opaque path, `receipts/{groupId}/{receiptId}.jpg`, valid for ≤10 minutes and bound to `Content-Type: image/jpeg`.
4. **Upload:** the client uploads with `File.upload(url, { httpMethod: 'PUT', headers: { 'Content-Type': 'image/jpeg' } })` (SDK 57 `expo-file-system`; `createUploadTask` if progress is needed).
5. **Verify:** a Storage `onObjectFinalized` function checks size, type and sha256 against the metadata. On a match it sets `READY`; otherwise it deletes the object and sets `FAILED`.
6. **Read access:** `storage.rules` allow `get` only to users with group access (cross-service `firestore.get`). All client writes are denied, because uploads only come through signed URLs. No public download tokens are used.

## Alternatives rejected
- **Upload through a callable function:** payload limits and cost for multi-megabyte images.
- **`@react-native-firebase/storage`:** viable, but needs a native module and an SDK split (see ADR-001). This is the fallback if `File.upload` PUT fails on either platform.

## Consequences
- Cloud Functions and Cloud Storage require the **Blaze** plan. Until the owner approves billing, this runs only in the emulator (signed URLs can't be emulated fully, so T08 includes a staging proof of concept after approval).
- Orphan cleanup is needed for receipts left at `PENDING` past a TTL.

## As built in T08 (2026-10-08)
- Callables `v2IssueReceiptUpload`, `v2GetReceiptUrl`; trigger `v2OnReceiptFinalized`; daily `v2CleanupReceipts` (`functions/src/receipts.ts`). The upload is authorized only when the server's expense already names the `receiptId`, so the photo uploads **after** its expense syncs.
- The server returns `{url, method, headers}`, not a bare URL. Production: V4 signed `PUT` with `x-goog-if-generation-match: 0` as a signed header, so the URL can create the object but never overwrite it. A lost response followed by a re-upload gets `412`, and the app treats that as "uploaded". **Not yet checked against real GCS.**
- Emulator: Admin can't sign without a service-account key, so when a Storage emulator is configured the server returns the emulator's JSON-API `POST` with its admin token. This is never selected in production.
- Read path: a 5-minute signed `GET` from `v2GetReceiptUrl` for any non-revoked member. No Firebase download tokens.
- The finalize trigger leaves objects that have no metadata alone. Cleanup deletes them after a 24 h grace period, so an admin or migration write is never removed mid-flight.
- Retention (proposed, owner to confirm; `RECEIPT_RETENTION` in `src/domain/receipts.ts`): PENDING → FAILED `EXPIRED` after 7 days. An unreferenced (replaced or removed) receipt is purged after 24 h. A deleted expense keeps its photo for 30 days.
- Production needs: the functions service account must hold `iam.serviceAccounts.signBlob` (Token Creator on itself), and the Storage trigger must run in the bucket's region.
