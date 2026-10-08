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
