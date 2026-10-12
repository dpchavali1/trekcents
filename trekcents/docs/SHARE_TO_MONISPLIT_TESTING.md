# Share to MoniSplit — Test Status

Branch: `feature/share-to-monisplit`

## What this branch implements

- Android Share target using Expo SDK 57's `expo-sharing` receiving support.
- Narrow Android receive types: `text/plain`, `image/jpeg`, `image/png`.
- Incoming text is parsed locally; raw shared content is not sent to the Worker.
- Incoming images are sanitized through the existing receipt pipeline before they can become an expense receipt.
- User selects an existing owner/editor group.
- Viewer/revoked groups cannot be used for Add Expense.
- Review uses the existing MoniSplit expense composer and therefore the existing exact-money validation, participant/date rules, SQLite save, outbox/idempotency, and receipt upload flow.
- User must explicitly tap Add expense.
- Basic duplicate warning compares the candidate to recent group expenses.
- App lock remains outside the router and therefore gates the share review screen.
- Synthetic parser tests cover completed expenses, OTPs, reversals, failures, incoming credits, ambiguous dollar symbols, and duplicate detection.

## iOS status

iOS receiving is intentionally **disabled in this test branch**.

Expo SDK 57's built-in receiving API is marked experimental. Expo documents that its iOS implementation opens the containing app from the Share Extension and that this behavior is not officially supported by Apple. That is appropriate for experimentation but not the store-compliance architecture selected for MoniSplit.

The production iOS implementation should use a real Apple-supported Share Extension with a minimal App Group inbox/snapshot, followed by final review and normal expense creation in the containing MoniSplit app.

Do not enable `ios.enabled` in the `expo-sharing` config merely to get an iOS demo build.

## Android test build

This feature changes native intent filters, so Expo Go is not proof.

Build an internal/development Android binary after this branch passes CI.

Test at minimum:

1. Open MoniSplit once and ensure at least one writable group exists.
2. From a notes/text app, share:
   `INR 1,850.00 spent at UBER using card ending 1234.`
3. Pick **MoniSplit** in Android Sharesheet.
4. Confirm detected amount/merchant.
5. Select any writable group.
6. Review the normal expense fields.
7. Tap **Add expense**.
8. Verify it is saved locally and syncs through the normal outbox.
9. Share the same text again and verify the duplicate warning.
10. Share an image/screenshot and verify it is sanitized and attached only after approval.
11. Cancel a share and verify no expense is created.
12. Test while MoniSplit app lock is enabled.
13. Test offline Add and reconnect.
14. Test a viewer-only group; it must not be writable.

## Example safety fixtures

Should prefill:

`USD 42.18 charged at COSTCO.`

Should not be treated as a completed expense:

`OTP 123456 for purchase of INR 900.`

`Your transaction for INR 850 at SWIGGY was reversed.`

`You received INR 2,500 from Ravi.`

A bare `$42.18` should not silently assume USD.

## Release blockers still open

- Physical Android device evidence.
- iOS production Share Extension.
- Final privacy-policy rewrite (the repository policy predates the current Cloudflare architecture and still contains placeholders).
- Play Data Safety review against the final binary.
- Apple App Privacy and App Review notes after the iOS extension is implemented.
- Native-speaker review of the new Hindi/Telugu strings.
