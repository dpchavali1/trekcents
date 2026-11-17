# MoniSplit — Share to MoniSplit
## Product, UX, Security, Privacy, Store-Compliance & Engineering Master Specification
### Claude Coding Handoff

**Version:** 1.0  
**Date:** 2026-10-12  
**Product:** MoniSplit  
**Existing repository:** `dpchavali1/trekcents`  
**Current app package / bundle identifier:** `com.trekcents.app`  
**Current app scheme:** `monisplit`  
**Target platforms:** Android and iOS  
**Feature name:** **Share to MoniSplit**  
**Primary objective:** Let a user share a transaction, payment confirmation, receipt, screenshot, or text from another app into MoniSplit, choose one of their existing groups, review the detected details, and explicitly add a normal MoniSplit expense.

---

# 0. IMPORTANT INSTRUCTIONS TO CLAUDE

This document is the implementation contract for the **Share to MoniSplit** feature.

Before writing product code:

1. Inspect the current `main` branch of the TrekCents/MoniSplit repository.
2. Read `trekcents/AGENTS.md`.
3. Confirm the exact Expo SDK major from `package.json`.
4. Follow the version-matched Expo documentation before using any Expo, React Native, EAS, config-plugin, native-extension, or native-module API.
5. Because this repository uses Expo Continuous Native Generation (CNG), **do not manually maintain generated `ios/` or `android/` changes**. Native behavior must be reproducible using app config, config plugins, Expo modules, or another approved CNG-compatible mechanism.
6. Preserve the existing package/bundle identifier `com.trekcents.app` unless the owner explicitly approves a migration.
7. Preserve the existing Cloudflare Worker API, local SQLite/outbox architecture, exact-money domain rules, participant rules, and existing expense command contracts.
8. Do not create a parallel “shared expense” accounting model.
9. Do not upload incoming shared content merely to parse it.
10. Do not automatically add an expense to a group.
11. Do not request SMS, notification-listener, contacts, broad photo-library, storage, location, microphone, or unrelated permissions for this feature.
12. Do not add third-party analytics, advertising SDKs, or cloud AI processing to the Share flow.
13. Do not claim Apple or Google approval is guaranteed. Implement the feature so it is designed to align with current platform policies, then document the final declarations and review notes required before submission.
14. Start with **Phase 0 audit/design only** and stop for approval before modifying product code.

---

# 1. CURRENT MONISPLIT BASELINE TO PRESERVE

At the time this specification was written, the existing mobile app includes:

- Expo SDK 57 / React Native application
- Expo Router
- package/bundle identifier `com.trekcents.app`
- app display name `MoniSplit`
- scheme `monisplit`
- local SQLite storage
- durable local expense/outbox architecture
- Cloudflare Worker backend
- device identity stored through platform-protected secure storage
- group memberships cached locally
- owner/editor/viewer access model
- shared exact-money domain logic
- deterministic split/allocation behavior
- receipt handling
- app lock
- English/Hindi/Telugu resources
- Android/iOS native builds through Expo/EAS/CNG.

The existing expense flow remains authoritative.

**Share to MoniSplit must end by invoking the same normal expense creation path used by manual expense entry.**

It must not bypass:

- local durable save
- outbox/idempotency
- role checks
- payer eligibility
- participant split rules
- currency validation
- category validation
- date validation
- receipt handling
- server authorization.

---

# 2. PRODUCT GOAL

Users often already have transaction information in another application:

- bank app
- credit-card app
- UPI/payment app
- wallet
- merchant app
- email client
- browser
- restaurant/booking app
- screenshot/photos viewer
- receipt/PDF viewer.

The goal is to let the user deliberately send that one item to MoniSplit using the operating system's normal Share action.

```text
Google Pay / Chase / HDFC / PhonePe / Gmail / Photos
                         ↓
                       Share
                         ↓
                     MoniSplit
                         ↓
             ₹1,850 · UBER / possible date
                         ↓
                  Choose group
                         ↓
                   Review expense
                         ↓
                    Add expense
                         ↓
          Existing MoniSplit save/outbox
```

This is **user-initiated import**, not background monitoring.

---

# 3. NON-NEGOTIABLE PRIVACY MODEL

The feature must have the following five guarantees:

1. **MoniSplit receives only the individual item that the user explicitly shares.**
2. **MoniSplit does not continuously inspect another app, SMS inbox, notification history, email inbox, or photo library.**
3. **Incoming shared content is processed locally on the device before user approval.**
4. **Raw shared text/image/file is not uploaded merely for parsing, analytics, AI, or diagnostics.**
5. **Nothing is added to a shared group until the user explicitly confirms Add Expense.**

Suggested explanation:

> **Share only what you choose.**  
> When you share a transaction or receipt to MoniSplit, it is analyzed on your device. Nothing is added to a group until you review and confirm it.

---

# 4. V1 SUPPORTED SHARE TYPES

V1 should deliberately be narrow.

## Required

### Plain text
`text/plain`

Examples:

```text
INR 1,850.00 spent at UBER on HDFC Bank card ending 1234.
You paid ₹850 to SWIGGY using UPI.
USD 42.18 charged at COSTCO.
```

### Single image
Support safe common image types such as JPEG and PNG, plus HEIC/HEIF only where platform decoding is tested.

Examples:
- payment confirmation screenshot
- receipt screenshot
- photographed bill
- merchant confirmation.

### URL shared as text
Treat a URL as text. Do not crawl it automatically in V1.

## Optional later
PDF receipt/invoice import.

## Explicitly out of V1
- video
- audio
- arbitrary `*/*`
- executable/archive files
- multiple files
- contacts
- location
- calendar
- clipboard monitoring.

Do not register MoniSplit for unsupported types.

---

# 5. SIMPLE USER EXPERIENCE

## Android

```text
Other app
  ↓ Share
MoniSplit
  ↓

Add to MoniSplit

₹1,850
Uber
Today

Choose group
[Sabarimala Trip ▾]

[Review & add]
```

Then:

```text
Review expense

₹1,850 INR
Uber
Paid by: You
Category: Transport
Split: Everyone eligible
Date: Oct 12

[Add expense]
Cancel
```

The final Add uses the existing normal MoniSplit save flow.

## iOS

Keep the Share Extension intentionally small:

```text
MoniSplit

₹1,850 · Uber

Add to
[Sabarimala Trip ▾]

[Save to MoniSplit]

Review in MoniSplit before
it becomes a group expense.
```

Because the iOS Share Extension is a separate process with tighter lifecycle/storage constraints, **do not move the whole MoniSplit SQLite database into the extension**.

Instead:

1. mirror only minimal group-picker metadata into an App Group container,
2. write a short-lived pending share candidate into the App Group container,
3. complete the extension,
4. on next MoniSplit foreground/open, import it,
5. show the normal Review Expense screen,
6. user explicitly confirms Add Expense,
7. normal SQLite/outbox save executes.

Do not rely on unsupported extension-to-app launching hacks.

---

# 6. EXISTING GROUP SELECTION

The user must be able to add the shared item to **any existing group they currently have writable access to**.

Eligibility:

- owner → selectable
- editor → selectable
- viewer → not writable
- revoked → never selectable
- locally removed → never selectable.

Viewer groups may appear disabled with “View only”.

Archived groups may appear under a collapsed **Archived** section.

Recommended ordering:

1. recently used share target
2. other active writable groups
3. archived groups collapsed.

If there is exactly one writable group, preselect it but still show the group name.

If there are no writable groups:

> No group is available for adding expenses.

Actions:
- Open MoniSplit
- Cancel.

Never create a group automatically from a share.

---

# 7. LOCAL DETECTION / PARSING

Parsing is never authoritative.

All parsers output a privacy-minimized local candidate:

```ts
interface SharedExpenseCandidate {
  candidateId: string;
  sourceKind: 'TEXT' | 'IMAGE' | 'URL' | 'PDF';
  amountMinor?: number;
  currencyCode?: string;
  merchant?: string;
  descriptionSuggestion?: string;
  transactionDate?: string;
  categorySuggestionId?: string;
  referenceHint?: string;
  confidence: {
    amount: 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';
    currency: 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';
    merchant: 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';
    date: 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';
  };
  createdAt: number;
  expiresAt: number;
}
```

Do not keep full card numbers, bank account numbers, OTPs, authentication codes, or full reference numbers.

## Text parser

Pipeline:

```text
Normalize Unicode
→ identify currency
→ identify amount candidates
→ reject balance/limit/reference numbers
→ identify direction
→ identify merchant/payee
→ identify date if present
→ confidence score
```

Recognize likely expense language such as:

- spent
- paid
- purchase
- charged
- debited
- payment to
- transaction at.

Try to distinguish:
- credit/refund
- money received
- OTP
- available balance
- card limit
- failed transaction
- reversal
- cash withdrawal
- credit-card bill payment
- account transfer.

Ambiguous content must not be silently guessed.

## Image parser

Use on-device extraction only.

Preferred:
1. local text recognition
2. deterministic financial parser
3. user review.

**No cloud OCR/AI in V1.**

If no high-quality, maintained, Expo-compatible on-device OCR is available, accept the image as a possible receipt and require manual amount/description entry rather than adding a risky dependency.

## URL

Do not automatically fetch arbitrary URL content.

A visible URL/hostname can be a low-confidence hint only.

---

# 8. UNTRUSTED INPUT RULES

Incoming share data is hostile external input.

Required controls:

- maximum text length
- MIME allowlist
- maximum image/file bytes
- safe generated filenames
- no path traversal
- no execution
- no HTML rendering
- no JavaScript evaluation
- no automatic URL fetching
- no shell/native command execution
- do not trust sender MIME alone.

For retained images:
- decode
- validate dimensions
- resize
- re-encode
- strip metadata/EXIF
- enforce existing receipt byte limits.

---

# 9. REVIEW SCREEN

The user must review all important accounting fields before shared group data is created.

Fields:

- group
- amount
- currency
- description
- payer
- category
- split
- date
- foreign-currency rate where applicable
- receipt attachment if retained.

Reuse the existing Add Expense UI/model as much as practical.

Defaults:

- description: detected merchant/payee suggestion
- payer: current user's linked participant if known
- category: existing MoniSplit classifier
- split: normal existing default, usually Everyone eligible
- date: detected date only if confident and valid
- currency: detected currency only if unambiguous.

Never invent participant linkage.

Foreign currency must use the existing manual FX path.

---

# 10. EXPLICIT USER APPROVAL

There must always be an explicit final:

> **Add expense**

No background add.  
No auto-accept.  
No timer-based add.  
No cloud write just because the user selected a group.

Only final confirmation invokes the existing normal expense creation path.

---

# 11. DUPLICATE PROTECTION

Two layers:

## Operation idempotency
Use the existing unique operation ID/outbox behavior. Double-tapping Add must not create two expenses.

## Candidate duplicate warning
Compare the candidate against recent group expenses using a minimized fingerprint such as:

```text
groupId
amountMinor
currencyCode
normalized merchant/description
date bucket
```

If likely duplicate:

> This may already be in Sabarimala Trip.

Show:
- View existing
- Add anyway.

Never hard-block legitimate same-value purchases.

---

# 12. RAW DATA LIFECYCLE

## Android
Prefer memory only.

If temporary persistence is needed:
- app-private storage
- generated safe name
- short TTL
- delete on Add/Cancel/expiry.

## iOS App Group
Store only minimum pending candidate and optional temp attachment.

Maximum TTL:
```text
24 hours
```

Delete sooner after:
- import
- Add
- Cancel
- account reset
- expiry.

## Approved receipt
Once user explicitly keeps an image as a receipt, move/re-encode it through the existing MoniSplit receipt pipeline.

---

# 13. LOGGING / ANALYTICS

Never log:
- raw shared text
- screenshot contents
- OCR output
- amount
- merchant
- account/card/reference numbers
- source file URI/path
- expense description.

Allowed fixed diagnostics:

```text
share_received_text
share_received_image
share_parse_success
share_parse_ambiguous
share_cancelled
share_candidate_expired
share_import_failed
share_added_expense
```

Safe dimensions may include:
- platform
- sourceKind
- parserVersion
- confidenceBucket
- fixed failureCode.

No financial payload values.

---

# 14. ANDROID IMPLEMENTATION

Use Android's supported share-target mechanism.

Expected action:
```text
android.intent.action.SEND
```

Required types:
```text
text/plain
image/jpeg
image/png
```

Add other types only after testing.

Do not use `*/*`.

Incoming content URIs:
- access only the URI supplied
- use temporary grant
- copy into MoniSplit temp storage if needed
- never enumerate sender storage
- do not assume filesystem paths
- close streams
- enforce size while copying.

Must work when:
- app closed
- backgrounded
- foregrounded
- app lock enabled
- another group open
- Activity recreated.

If app lock is enabled:
1. stage minimum payload privately
2. require unlock
3. do not reveal amount/merchant behind lock
4. continue after unlock.

Because the app uses Expo CNG, implement native share configuration through a supported config plugin / approved module / internal reproducible plugin.

Do not hand-edit generated Android files as the lasting solution.

### Android permission rule

Share to MoniSplit itself should add **no new dangerous runtime permission**.

Do not add:
- READ_SMS
- notification listener
- READ_CONTACTS
- broad image/media permission
- READ_EXTERNAL_STORAGE
- MANAGE_EXTERNAL_STORAGE
- location
- microphone.

---

# 15. iOS SHARE EXTENSION

Use a real Share Extension.

Its responsibility is only:

- receive explicitly shared item
- safe local parse/preview
- show minimal writable group snapshot
- choose target group
- write short-lived pending candidate
- complete.

It must not be a second copy of the full app.

## Activation rules
Allow only:
- text
- URL
- one supported image.

Avoid broad activation rules.

## App Group
Use an approved identifier derived from the existing bundle identity, for example conceptually:

```text
group.com.trekcents.app.share
```

Verify actual signing/entitlement requirements first.

The main app mirrors only minimal group metadata:

```ts
interface ShareGroupSnapshot {
  schemaVersion: number;
  generatedAt: number;
  uid: string;
  groups: Array<{
    groupId: string;
    name: string;
    currencyCode: string;
    role: 'owner' | 'editor' | 'viewer';
    revoked: boolean;
    archived: boolean;
  }>;
}
```

Do NOT mirror:
- expense history
- balances
- invite tokens
- device secret
- bearer JWT
- receipt URLs
- full SQLite database.

The snapshot is only UI convenience, never authorization.

## Pending envelope

```ts
interface PendingShareEnvelope {
  schemaVersion: number;
  candidateId: string;
  targetGroupId?: string;
  sourceKind: 'TEXT' | 'IMAGE' | 'URL';
  candidate: SharedExpenseCandidate;
  attachmentRelativePath?: string;
  createdAt: number;
  expiresAt: number;
}
```

Use atomic writes where possible.

## Main app import
On foreground/start:

1. safely enumerate pending envelopes
2. reject unknown schema
3. purge expired
4. verify current uid/snapshot ownership
5. revalidate group membership/role
6. copy allowed attachment into normal temp area
7. delete App Group envelope
8. show Share Review
9. final save only after user confirmation.

If multiple pending items exist, show:
> 2 shared items waiting

Never silently add them.

---

# 16. iOS GROUP SNAPSHOT FRESHNESS

Refresh snapshot when:
- memberships load
- group created
- group joined
- access revoked
- group removed from phone
- archive changed
- account identity changes
- app enters background after membership changes.

Snapshot is account-scoped.

If current identity does not match snapshot uid, extension must not display those groups.

Resetting MoniSplit identity must delete share snapshot and pending inbox.

---

# 17. APP LOCK

Android share flow must respect existing MoniSplit lock.

iOS extension should not expose existing financial history/balances.

The extension may show:
- the content the user just chose
- group names
- group currency
- role/writable state.

Final accounting review occurs in the main app.

Do not casually share app-lock secrets/state into the App Group.

---

# 18. OFFLINE BEHAVIOR

Parsing should not require network.

Android:
- final Add may use existing local-first save/outbox behavior when offline.

iOS:
- extension stages locally
- main app final Add uses normal offline behavior.

This feature should still be useful without network.

---

# 19. SHARED IMAGE AS RECEIPT

On review:

```text
Attach shared image as receipt   [✓]
```

If kept, route through existing receipt preparation:
- decode
- resize
- re-encode
- strip metadata/EXIF
- hash
- size validation
- app-private persistence
- existing receipt upload.

Do not upload original unprocessed image if existing receipt rules require sanitized JPEG.

---

# 20. PERSONAL DATA MINIMIZATION

Shared text may include:
- last four card digits
- bank account fragments
- transaction IDs
- phone numbers
- reference codes.

Strip these from the default user-facing description.

Example:

Input:
```text
INR 1,850 spent on HDFC Card xx1234 at UBER. Ref 987654321.
```

Candidate:
```text
amount: INR 1,850
merchant: Uber
```

Do not default description to:
```text
Uber - Card 1234 Ref 987654321
```

A short local-only hash may be used for duplicate detection if justified.

---

# 21. MONEY / CURRENCY SAFETY

Never use JavaScript floating-point as accounting truth.

Use existing exact minor-unit/currency rules.

For ambiguous `$`:
> We found $42.18. Choose the currency.

Do not silently choose USD without sufficient evidence.

Foreign currency goes through existing manual-rate flow.

---

# 22. DATE / PARTICIPANT SAFETY

Use existing domain date rules.

A detected date is only a suggestion.

If it violates payer eligibility:
> This date is before the selected payer joined this group.

User must correct date or payer.

Do not bypass late-joiner rules.

---

# 23. CATEGORY SAFETY

Detected merchant can feed the existing MoniSplit category suggestion logic.

Do not create a separate cloud classifier.

User can override.

Past expenses are never silently recategorized when parser rules change.

---

# 24. CANCEL / FAILURE

Cancel means:
- no expense
- no cloud write
- temp candidate deleted.

V1 should not add Save for Later unless Phase 0 proves it necessary.

If parser fails:
> We couldn't read the transaction details. You can still enter them manually.

Actions:
- Enter details
- Cancel.

If group unavailable:
> This group can no longer accept changes from this account.

Viewer:
> You can view this group, but you can't add expenses.

Do not show raw native errors.

---

# 25. DATA RETENTION

Raw incoming text:
- preferably memory only
- if staged, max 24 hours.

Temporary image:
- delete after conversion to approved receipt, Cancel, or expiry.

Candidate:
- delete after Add, Cancel, or expiry.

Approved expense/receipt:
- normal MoniSplit retention rules.

---

# 26. PRIVACY POLICY UPDATE

Before release, privacy policy should accurately say, in substance:

> **Shared content:** When you choose MoniSplit from another app's Share menu, MoniSplit receives only the text, image, link, or supported file you selected. MoniSplit processes that content on your device to help prepare an expense. The shared content is not uploaded merely for analysis. Nothing is added to a shared group until you review and confirm the expense. If you choose to keep a shared image as a receipt, the processed receipt is handled according to MoniSplit's normal receipt-storage policy.

Do not overclaim:
- “no collection” if approved expense later syncs
- end-to-end encryption unless implemented
- permanent secure deletion if not guaranteed.

---

# 27. GOOGLE PLAY COMPLIANCE PROFILE

The design must follow minimum-scope access.

The user explicitly invokes:
```text
Share → MoniSplit
```

This is preferable to broad background access.

### Data Safety
Before release, review the Play Data Safety form against the actual final binary and data flows.

For this feature:
- untransmitted local share processing is different from data sent to MoniSplit backend
- approved expense/receipt data sent to backend must be declared truthfully
- encryption-in-transit, retention, and deletion statements must match reality.

### Store description
Good:
> Share a transaction or receipt to MoniSplit, review the details, and add it to one of your groups.

Avoid:
> MoniSplit automatically reads your banking activity.

The first share flow should say:
> MoniSplit uses only the item you shared to prepare this expense.

---

# 28. APPLE APP STORE COMPLIANCE PROFILE

Use Apple's supported Share Extension model.

Do not use private APIs.

Do not add protected-resource usage descriptions unless the feature truly requests that resource.

Receiving an image from a Share Extension is not a reason to request broad Photos access.

Review App Store Connect privacy declarations after implementation.

App Review notes should explain exactly how to test:

1. create/join a writable group
2. open Photos/Notes/Safari or another supported app
3. Share text/image
4. choose MoniSplit
5. choose group
6. review in MoniSplit
7. Add Expense.

Provide a valid reviewer/demo path where required.

---

# 29. ACCESSIBILITY

Required:
- VoiceOver/TalkBack labels
- Dynamic Type/font scaling
- good contrast
- minimum 44pt/44dp targets
- logical focus
- no color-only confidence meaning
- accessible errors
- disabled viewer groups explained.

iOS extension must not clip important controls at large text sizes.

---

# 30. INTERNATIONALIZATION

All feature UI strings go through existing MoniSplit i18n.

Languages:
- English
- Hindi
- Telugu.

Incoming source text is not translated.

Do not pretend unsupported localized bank wording can be parsed.

---

# 31. PARSER VERSIONING / FIXTURES

Use a parser version such as:
```text
share-parser-v1
```

Synthetic fixtures only.

Examples:

```text
INR 1,850.00 spent at UBER using card ending 1234.
```
Expected:
```text
185000 INR, merchant Uber
```

```text
You received INR 2,500 from Ravi.
```
Expected:
```text
not a normal expense suggestion
```

```text
OTP 123456 for purchase of INR 900.
```
Expected:
```text
do not create expense suggestion solely from OTP
```

```text
USD 42.18 charged at COSTCO.
```
Expected:
```text
4218 USD, merchant Costco
```

```text
Your transaction for INR 850 at SWIGGY was reversed.
```
Expected:
```text
not a normal expense suggestion
```

Never commit real customer messages.

---

# 32. ANDROID ACCEPTANCE TESTS

- [ ] MoniSplit appears for text/plain
- [ ] appears for supported images
- [ ] does not appear for unrelated types
- [ ] works app closed/background/foreground
- [ ] app lock prevents pre-unlock financial disclosure
- [ ] content URI works without broad storage permission
- [ ] temp content removed after Cancel
- [ ] temp content removed after import
- [ ] raw share not logged
- [ ] any writable active group can be selected
- [ ] viewer cannot add
- [ ] revoked group cannot add
- [ ] existing SQLite/outbox path is reused
- [ ] offline Add remains durable
- [ ] double tap is idempotent
- [ ] likely duplicate warns
- [ ] foreign currency uses normal FX flow
- [ ] image uses normal receipt sanitization
- [ ] identity reset clears pending share
- [ ] no SMS/notification/storage/contacts permission added.

---

# 33. iOS ACCEPTANCE TESTS

- [ ] Share Extension appears for text
- [ ] appears for supported image
- [ ] narrow activation rules
- [ ] current writable groups shown
- [ ] wrong-uid snapshot rejected
- [ ] viewer/revoked group not writable
- [ ] extension works while app not running
- [ ] large input fails safely
- [ ] pending envelope written atomically
- [ ] main app imports it
- [ ] envelope deleted after import
- [ ] expired envelope purged
- [ ] reset clears App Group share state
- [ ] no JWT/deviceSecret in App Group
- [ ] final review required in main app
- [ ] existing outbox saves approved expense
- [ ] image becomes receipt only after approval
- [ ] no private API/app-opening hack
- [ ] VoiceOver/Dynamic Type pass
- [ ] TestFlight physical-device test passes.

---

# 34. SECURITY TESTS

- [ ] text length limit
- [ ] oversized image safe rejection
- [ ] filename/path traversal blocked
- [ ] MIME mismatch safe
- [ ] HTML never rendered as HTML
- [ ] javascript: URL never executed
- [ ] arbitrary URL not fetched
- [ ] OCR output treated untrusted
- [ ] card/account/reference details minimized
- [ ] raw share absent from diagnostics
- [ ] raw share absent from analytics
- [ ] raw share absent from Cloudflare requests before Add
- [ ] Cancel causes zero expense mutation
- [ ] App Group has no auth secret
- [ ] account switch cannot reveal prior candidate
- [ ] tampered envelope rejected
- [ ] unknown schema fails closed
- [ ] expired candidate cannot silently become expense.

---

# 35. REGRESSION / REAL DEVICE QA

Existing checks remain green:
```text
npm test
npm run typecheck
npm run lint
npx expo-doctor
```

Share-target changes are native; Expo Go is not sufficient proof.

Physical testing required on:
- Samsung Android device
- another modern Android device if available
- current iPhone/iOS
- at least one previous supported iOS if practical.

Test from:
- Chrome/Safari
- Photos/Gallery
- Notes/text app
- Files where supported
- synthetic payment-like content.

No real bank account is required for QA or App Review.

---

# 36. STORE SUBMISSION CHECKLIST

## Google Play
- [ ] Privacy policy updated
- [ ] Data Safety reviewed against final binary
- [ ] no unnecessary permission in merged manifest
- [ ] listing accurately describes user-initiated share
- [ ] internal test validates share target
- [ ] support/privacy contact current.

## Apple
- [ ] Share Extension target/signing/App Group correct
- [ ] App Privacy reviewed
- [ ] privacy policy updated
- [ ] Review Notes explain flow
- [ ] TestFlight real-device test complete
- [ ] demo/reviewer path supplied
- [ ] narrow activation rules
- [ ] purpose strings remain accurate.

---

# 37. OFFICIAL POLICY / PLATFORM SOURCES TO RECHECK

Policies change. Before implementation details and before submission, recheck current official documentation.

Relevant official sources at the time of this spec:

### Android / Google
- Android Developers — Receive simple data from other apps
- Google Play — Permissions and APIs that Access Sensitive Information
- Google Play — Developer Program Policy / User Data
- Google Play — Data safety
- Google Play guidance favoring minimum-scope alternatives such as Sharesheet/system pickers where appropriate.

### Apple
- Apple Developer — Share Extensions / App Extension Support
- Apple — App Review Guidelines
- Apple — User Privacy and Data Use
- App Review Help — Purpose strings
- App Review Help — Provide information for a complete review.

This specification is not a guarantee of store approval.

---

# 38. SUGGESTED CODE ORGANIZATION

```text
src/
  share/
    types.ts
    candidate.ts
    textParser.ts
    parserRules.ts
    duplicate.ts
    sanitize.ts
    retention.ts
    groupPickerModel.ts

  features/
    share/
      ShareReviewScreen.tsx
      ShareGroupPicker.tsx
      ShareImportBanner.tsx
      ShareError.tsx

  data/
    shareInbox.ts
    shareSnapshot.ts

  app/
    share.tsx

plugins/
  withMoniSplitShareTarget.ts
  withMoniSplitShareExtension.ts

tests/
  share/
    parser.test.ts
    duplicate.test.ts
    retention.test.ts
    groupPicker.test.ts
    security.test.ts
```

Exact layout may change after Phase 0.

Do not put native platform logic into accounting-domain modules.

---

# 39. EXPO CNG RULES

The project requires CNG-safe changes.

Phase 0 must choose a reproducible method for:

### Android
- intent filters
- cold/warm ACTION_SEND handling
- URI grants
- native-to-JS handoff.

### iOS
- Share Extension target
- activation rules
- App Group entitlement
- EAS signing/build compatibility.

Allowed approaches:
1. official Expo mechanism for current SDK, if available
2. well-maintained audited Expo-compatible plugin/module
3. small internal config plugin / Expo module.

Do not choose a dependency just because an old blog post says it works.

Do not make manual post-prebuild edits part of the production build process.

---

# 40. IMPLEMENTATION PHASES

## Phase 0 — Audit only
Claude reports:
- exact branch/commit
- current Expo versions
- normal Add Expense path
- writable-group query
- app-lock integration
- receipt sanitizer path
- Android share-target approach
- iOS extension approach
- App Group proposal
- dependency changes
- manifest/entitlement impact
- privacy/storage boundary
- test plan
- rollback plan
- store declaration impact.

Stop for approval.

## Phase 1 — Shared parser/candidate
Implement:
- candidate schema
- text parser
- confidence
- redaction
- duplicate detection
- expiry
- tests.

## Phase 2 — Android
Implement:
- ACTION_SEND
- safe temp copy
- app-lock flow
- group picker
- review
- normal expense save.

Physical-device test required.

## Phase 3 — iOS Share Extension
Implement:
- target
- activation rules
- App Group
- group snapshot
- pending inbox
- minimal UI.

## Phase 4 — iOS main-app import
Implement:
- inbox read/cleanup
- membership revalidation
- review
- normal Add
- receipt handoff.

TestFlight real-device test required.

## Phase 5 — Optional on-device image OCR
Only if the selected solution is well-maintained, local, Expo-compatible, and reviewed.

Otherwise ship without OCR.

## Phase 6 — Hardening
- lifecycle
- security
- accessibility
- account switch/reset
- localization
- duplicate handling
- temp cleanup
- diagnostics.

## Phase 7 — Store readiness
- policy recheck
- privacy policy
- Data Safety
- App Privacy
- Review Notes
- support docs.

---

# 41. OUT OF SCOPE

Do not add:
- SMS reading
- notification reading
- bank aggregation
- email inbox scanning
- clipboard monitoring
- automatic merchant web lookup
- live FX
- automatic expense posting
- cloud OCR
- cloud LLM parsing
- advertising profiling
- location
- contacts
- broad storage.

Each requires a separate review.

---

# 41A. GOOD TO HAVE (LATER)

Not scheduled. Recorded so it is not lost; each still needs its own plan before work starts.

## Person-to-person payment → repayment to a group member

Source: user feedback (Reddit, 2026-11-17): "the hard part of share-to-parse is the direction and counterparty, not the amount".

Already covered today: direction (credits, refunds, reversals, card bill payments are flagged, not added);
per-merchant memory of group, category and split people (`src/share/state.ts`); warn-only duplicate check
(`src/domain/duplicateExpense.ts`, `src/share/duplicate.ts`); the receiver's credit SMS is rejected as INCOMING,
so one payment cannot become two entries.

Gap: a sent-money message to a person ("debited ₹500 to ravi@okaxis", "Paid ₹500 to Ravi") only shows the TRANSFER
warning. If the user continues, it is saved as an expense, not as a repayment to that member. If the friend also
records the repayment, balances end up wrong.

Wanted:
- When a debit names a person or UPI ID rather than a known merchant, offer "Record as a repayment to…" with the
  group's members, alongside the normal expense path.
- After the first choice, remember payee key (normalized UPI ID or name) → participant, per group, on the device
  only (same pattern and preselect threshold as merchant memory). Suggest it on later shares; never post automatically.
- Drop the memory when the participant leaves the group, and on sign-out or erase.
- Match a new repayment against existing repayments between the same two people (amount, date ±1 day) and warn,
  as the expense duplicate check does.

Constraints: no contacts access (§41); the payee key is personal data, so `docs/DATA_INVENTORY.md` and
`PRIVACY_POLICY.md` are updated in the same PR, with the deletion path and its test; hi/te copy for any new strings.

---

# 42. DEFINITION OF DONE

The feature is done only when:

1. Android receives supported text/image shares.
2. iOS has a supported reproducible Share Extension.
3. User can choose any currently writable existing group.
4. Viewer/revoked groups cannot receive an expense.
5. User reviews accounting fields.
6. Add is explicit.
7. Existing SQLite/outbox expense save path is reused.
8. Raw shared content does not reach cloud before Add.
9. Shared image follows existing receipt sanitization after approval.
10. Temp data is bounded and auto-deleted.
11. No SMS/notification/broad-storage permission is introduced.
12. App lock protects Android share content.
13. iOS App Group contains no auth secret.
14. Account switch/reset clears account-scoped share state.
15. Duplicate warning/idempotency works.
16. Foreign currency uses existing exact-money/manual-FX rules.
17. Existing tests stay green.
18. Physical Android and iOS tests pass.
19. Privacy/store declarations match implementation.
20. No unresolved P0 privacy/security/data-integrity issues remain.

---

# 43. PHASE 0 QUESTIONS CLAUDE MUST ANSWER

| Question | Required output |
|---|---|
| Source branch | Exact branch and commit |
| Expo SDK | Exact versions |
| Android share API | Exact CNG-compatible implementation |
| iOS extension | Exact CNG/EAS-compatible implementation |
| App Group | Exact proposed entitlement identifier |
| Group picker | Existing query/code to reuse |
| Roles | How viewer/revoked groups are handled |
| Add Expense | Existing save path to reuse |
| App lock | Cold/warm share unlock behavior |
| Receipt | Existing sanitizer/persistence path |
| Parser | Local-only architecture |
| OCR | Local implementation or deferred |
| Temp storage | paths/TTL/cleanup |
| Reset/account switch | pending data erasure |
| Duplicate protection | algorithm + UX |
| Security | MIME/size/path validation |
| Logging | allowlisted events |
| Android permissions | merged manifest impact |
| iOS entitlements | extension/App Group impact |
| Play compliance | Data Safety/privacy impact |
| Apple compliance | App Privacy/Review Notes impact |
| Tests | automated + real-device plan |
| Rollback | safe disable/removal plan |

Claude must stop for approval after Phase 0.

---

# 44. COPY/PASTE HANDOFF PROMPT

> Implement **Share to MoniSplit** inside the existing `dpchavali1/trekcents` repository using `MoniSplit_Share_To_App_Claude_Master_Spec.md` as the product/security/engineering contract. Read `trekcents/AGENTS.md` first. Preserve the existing Expo Router architecture, package/bundle identifier, SQLite/outbox model, Cloudflare backend, exact-money/domain rules, role enforcement, app lock, and receipt pipeline. The feature must be user-initiated: receive only the specific text/image/link the user shares, process it locally, let the user choose any writable existing group, show the normal expense fields for review, and require an explicit Add Expense confirmation before creating shared data. Do not add SMS, notification-listener, contacts, broad storage, location, or unrelated permissions. Do not upload incoming content merely for parsing or use cloud AI/OCR in V1. Android should use the supported OS share-target mechanism. iOS should use a real Share Extension with a minimal App Group snapshot/inbox rather than moving the full MoniSplit database into the extension. Because the project uses Expo CNG, all native configuration must be reproducible through app config/config plugins/approved Expo-compatible modules; do not rely on hand-edited generated native files. Start with **Phase 0 only**, answer every Phase 0 question, report conflicts/risks, and stop for approval before changing product code.

---

# 45. PRODUCT SUMMARY

```text
User sees transaction / receipt
           ↓
         Share
           ↓
        MoniSplit
           ↓
  “₹1,850 · Uber”
           ↓
   Choose Sabarimala Trip
           ↓
      Review details
           ↓
      Add expense
```

Trust message:

> **You choose what to share. MoniSplit prepares the expense on your device. Nothing is added to a group until you confirm it.**

That privacy boundary is more important than trying to understand every possible transaction automatically.
