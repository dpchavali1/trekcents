# MoniSplit brand consistency audit (Brand Guardian), 2026-11-11

Read-only audit of `release-vc11` checkout at /Users/dchavali/GitHub/trekcents/trekcents.
Source of truth: `docs/BRAND_GUIDELINES.md` (v1.0), `src/brand.ts`, `src/components/BrandMark.tsx`, `src/theme/tokens.ts`.

## What is already solid (no action)

- Name spelling is clean. There are no `Monisplit`, `Moni Split` or `MONISPLIT` strings in src, web/src, web public, store-assets, admin or worker. `app.json:3`, iOS `CFBundleDisplayName`, Android `app_name`, the email sender and subject (`worker/src/webauth/email.ts:25,40`) and the admin `<title>` all say MoniSplit.
- The mark geometry is the same in `assets/brand/monisplit-mark.svg`, native `src/components/BrandMark.tsx` and web `web/src/components/BrandMark.tsx`: same clip polygons, same 1024 grid. The slash centre matches §3 (about 534,480 to 482,660, 28 units wide).
- The web takes its colours from the native tokens (`web/src/theme/cssVars.ts:1`), so the app and web palettes cannot drift apart.
- The promise "Shared expenses, without the work." is used on native sign-in, native empty Home, web header, web hero eyebrow and web sign-in. It has one hi translation and one te translation, the same on native and web. hi/te strings keep "MoniSplit" in Latin script.
- The old name does not appear in user-visible copy, `PRIVACY_POLICY.md` or `SUPPORT.md`.

---

## HIGH

### H1. The guest report page (view-only link) uses the old palette and has no MoniSplit identity
- Evidence: `worker/src/guestReport.ts:138` `<title>${group.name} · group report</title>` (no MoniSplit). `:140-143` uses the warm-grey and green palette (`--bg:#f7f7f5`, `--good:#1f6f5c`, `--link:#1f5f8b`, chart `--c0:#2f7d6d`…). There is no mark, favicon or wordmark. MoniSplit appears only in the footnote at `:197`.
- Why it matters: this page reaches people who don't have the app. It is the most-shared acquisition surface, and it looks like a different product. It does not use Moni Blue, Moni Paper or Moni Ink, so §4, §9 and §12 ("random blue/cyan variants") all fail.
- Fix: generate this page's `:root` variables from `src/theme/tokens.ts` (`light`/`dark`, as `web/src/theme/cssVars.ts` already does). Add an inline mark (the SVG from `assets/brand/monisplit-mark.svg`) and the "MoniSplit" wordmark in a header. Set the title to `${group} · MoniSplit` and add `<link rel="icon" href="https://monisplit.com/favicon-32.png">`. Use `chart` from tokens for the category colours.

### H2. The invite join page (`/join/:token`) uses the same off-brand palette
- Evidence: `worker/src/joinPage.ts:20-21` sets `--accent:#1f6f5c` (green) in light mode and `#5cc2a6` in dark, with `--bg:#f7f7f5`. The buttons at `:27` are green. There is no mark and no favicon (`:12-19`).
- Why it matters: every invitee lands here before installing. The primary action is green, but §4 reserves green for success and money states and makes blue the action colour. The first impression contradicts the store icon and the web.
- Fix: same as H1. Use token-derived variables (`accent`=Moni Blue, `bg`=Moni Paper, dark `#0A0E24`), a 64 px mark above the H1, and a favicon. Put the H1/H2 pages in one shared `worker/src/brandHead.ts` so they can't drift again.

### H3. The positioning conflicts: the guidelines say "global, no country money symbols", the product is India-first, and the social card shows dollars
- Evidence:
  - Guidelines: `docs/BRAND_GUIDELINES.md:15` ("global usefulness without country-specific money symbols") and the first voice example at `:208` ("You owe Ravi $42.50").
  - The product and listing are India-first: `PUBLISHING.md:151` (subtitle "Split bills from UPI messages") and `:154` (keywords `hisab,kharcha`), `web/index.html:28` (`"priceCurrency":"INR"`), and the store screenshots ("Goa Trip", "Flat 4B" in ₹, `store-assets/README.md:3`).
  - `web/public/og-image.png`, the WhatsApp/Facebook preview for monisplit.com, shows "Uber $28.42 · Chicago Trip".
- Why it matters: the link preview Indian users see most often shows a US trip in dollars, while the store and app show ₹ and UPI. The surfaces tell two different market stories, and the guideline itself is the cause.
- Fix: settle the positioning in §1. Suggested wording: "India-first, works in any currency; the mark carries no currency symbol". That keeps the misuse rule about no currency in the *logo*. Change the voice examples to ₹-first (`"You owe Ravi ₹420"`). Regenerate `og-image.png` with a ₹ UPI example (for example "Swiggy ₹1,240 · Goa Trip"), to match the store screenshots.

---

## MEDIUM

### M1. The Play feature graphic uses a tagline outside the hierarchy and a typed wordmark
- Evidence: `store-assets/play-feature-graphic-1024x500.png` reads "Split shared expenses. See who owes whom.", which is not one of the three lines in §2 / `MONISPLIT_COPY` (`src/brand.ts:18-22`). Its "MoniSplit" is typed text with a plain ink M, not the outlined wordmark with the icon-built M (§5 lines 169-173). The tile also has a drop shadow (§3 line 91, §12 "glossy 3D effects"). `og-image.png` also sets "MoniSplit" as plain white text instead of `monisplit-wordmark-reversed.svg` (§9 table line 242).
- Fix: rebuild the feature graphic with `assets/brand/monisplit-wordmark.svg`, the hero line "Stop entering expenses. Just share them." (or the promise), and no shadow. Use the reversed wordmark on the OG card.

### M2. The OG image and the Play feature graphic have no source files
- Evidence: `scripts/` has only `make-share-card.mjs` (for `store-assets/src/share-card.svg`). Nothing in `scripts/` or `tools/` references `og-image` or `feature-graphic`.
- Why it matters: §3 "Important asset rule" (lines 95-105) requires regenerating the OpenGraph image whenever the geometry changes. These two files can't be regenerated, so they will drift (M1 and H3 are already examples).
- Fix: add `store-assets/src/og-image.svg` and `store-assets/src/feature-graphic.svg`. Extend `make-share-card.mjs`, or add a sibling script, to render them. Add both to the §3 regeneration list with their script.

### M3. A fourth tagline on the public web Home
- Evidence: `web/src/routes/Home.tsx:161` `<h2>{t('Capture first. Review once. Settle clearly.')}</h2>`. §2 (line 51) defines the payoff as "Spend together. Settle clearly.", and §12 line 285 forbids "a different tagline on every surface". The payoff is used only in `web/public/manifest.webmanifest:4`.
- Fix: use the payoff "Spend together. Settle clearly." as this h2, which §2 places exactly here ("supporting copy after the capture story"). If the owner prefers the new line, add it to §2 and `MONISPLIT_COPY` and retire the old one. Don't keep both.

### M4. In dark mode the web wordmark doesn't follow the reversed-wordmark rule
- Evidence: `web/src/styles.css:23-24` colours `Moni` with `var(--ink)` and `Split` with `var(--accent)`. In dark mode the accent is `#8AA4FF` (`src/theme/tokens.ts:66`), so the header shows near-white "Moni" and periwinkle "Split". §9 (line 241) says dark UI uses the reversed wordmark (white and Moni Cyan).
- Fix: add dark-scheme overrides `.brand-wordmark-split { color: #F7F8FC }` with a cyan accent, matching `monisplit-wordmark-reversed.svg`. Alternatively, amend §9 to allow "Split in the dark accent" for typed wordmarks. Write the decision down either way.

### M5. The canonical copy constants are never used, so the taglines are copied by hand into ~12 places
- Evidence: `MONISPLIT_COPY` (`src/brand.ts:18-22`) has no importers. The strings are hand-typed at `src/features/app/SignInGate.tsx:101`, `src/features/groups/HomeScreen.tsx:193`, `src/features/settings/shareApp.ts:11` (variant "Try MoniSplit, shared expenses without the work."), `web/src/components/Layout.tsx:93`, `web/src/routes/Home.tsx:146-147`, `web/src/routes/SignIn.tsx:38`, `web/src/prerender.tsx:13`, `web/src/components/usePageMeta.ts:9`, `web/index.html:7,8,18,28` and `web/public/manifest.webmanifest:4`. Drift has already started: `web/index.html:18` og:title has lowercase "stop" while `:7` has "Stop".
- Fix: the `tr()`/`t()` extraction needs literal strings, so keep the literals and add a jest test that greps these files for `MONISPLIT_COPY.promise/hero/payoff` verbatim and fails on near-miss variants. Fix the og:title casing.

### M6. Native and web exports, and in-app copy, describe the same suggested payments in different words
- Evidence:
  - Export labels: native `src/features/sharing/ExportSheet.tsx:29` "Suggested transfers" / "Suggested only; no payment sent.", and web `web/src/routes/ExportPanel.tsx:23` "Suggested transfers" / "Suggested only; no payment has been made.".
  - In-app the same thing is called "Suggested payments" (`src/features/settings/SettingsSheet.tsx:557`, `src/features/dashboard/Dashboard.tsx:222`, `web/src/routes/Help.tsx:51`).
  - The "we don't move money" promise (§7 line 217) has four wordings: "does not transfer money" (`SettingsSheet.tsx:557`), "never moves money" (`Dashboard.tsx:222`, `worker/src/guestReport.ts:197`), "does not move money" (`web/src/routes/Group.tsx:489`) and "never sends or takes money itself" (`src/help/content.ts:27`).
- Fix: use "Suggested payments" in both exports and one shared disclaimer string. Add a short "Canonical microcopy" list to §7 ("MoniSplit never moves money.", "Nothing is added until you approve it.", "Saved on this phone.") and use those exact keys.

---

## LOW

### L1. Leftover technical identifiers with the old name (most are immutable)
- Evidence: package/bundle `com.trekcents.app` appears in `app.json:12,19`, the public Play URL `src/brand.ts:27`, JSON-LD `web/index.html:28`, the intent URL `worker/src/joinPage.ts:6` and the APNs topic `worker/src/apns.ts:8`. Devtools also show the cookie `__Host-trekcents_session` (`worker/src/webauth/cookies.ts:1`) and the header `X-TrekCents-CSRF` (`web/src/auth/api.ts:33`). `app.json:4` has slug `trekcents`. All other `trekcents.*` hits are storage keys and log tags that users don't see.
- Fix: you can't rename the store package ID after publishing. Record it as an accepted exception in §12 ("internal name may remain in immutable store IDs, storage keys and cookies; never in copy, titles or graphics") so future audits don't re-flag it. Rename the CSRF header only if convenient. Renaming the cookie signs everyone out, so it isn't worth it.

### L2. The splash doesn't match the §9 table
- Evidence: the splash uses figures-only `./assets/android-icon-foreground.png` on flat `#1330D4` (`app.json` expo-splash-screen block, lines ~79-83). §9 line 242 says "Moni Blue background (splash…): Blue tile as is". The next screen then shows the tiled mark on Moni Paper (`src/app/_layout.tsx:38`). `assets/splash-icon.png` is unused.
- Fix: either change §9 to "splash: figures on flat Moni Blue (the screen is the tile)", which matches current behaviour, or point the splash at a tile-on-blue image. Delete or reuse `assets/splash-icon.png`.

### L3. The dark palette adds an extra cyan and puts cyan on interactive focus
- Evidence: in dark mode `cyan:'#5ED6DE'` and `focus:'#5ED6DE'` (`src/theme/tokens.ts:70,81`), against brand cyan `#60CDD6`. §4 lines 129-140 make blue the colour for selection and interaction, and cyan the colour for non-interactive accents. §12 line 280 says "random blue/cyan variants".
- Fix: if `#5ED6DE` is needed for contrast, record it in §4 as "Dark UI cyan (derived)" next to the documented light derivation `#0B7480`. Otherwise use `MONISPLIT_BRAND.cyan`. Either make the dark focus ring the dark accent `#8AA4FF`, or note in §4 that cyan focus rings are allowed in dark mode.

### L4. The wordmark looks different on native and web, and the web mark has extra styling
- Evidence: native shows a plain one-colour `<Heading>MoniSplit</Heading>` (`src/features/groups/HomeScreen.tsx:148`, `src/features/app/SignInGate.tsx:100`). The web uses the two-tone `BrandWordmark` (`web/src/components/BrandWordmark.tsx:4`). The web CSS forces the mark to 39 px and adds a blue drop shadow (`web/src/styles.css:26`), which overrides `BrandMark`'s `size` prop (default 40).
- Fix: add a native `BrandWordmark` (two `Text` spans, ink and accent) for sign-in and Home, or state in §5 that the two-tone treatment is web-only. Remove the box-shadow (§3 line 91), and let `size` control dimensions.

### L5. The share card and promo copy say the expense is "filled in" instead of "prepared, then you decide"
- Evidence: `store-assets/src/share-card.svg:31` "Share a bank or UPI message, expense filled in", which is also a feature checklist (`:27-42`); §11 line 271 says "no tiny feature checklist". `PUBLISHING.md:152` (iOS promotional text) says "MoniSplit fills in the expense". §2 line 47 says "Never imply that MoniSplit silently adds financial records".
- Fix: share card bullet: "Share a bank or UPI message. Check it, then add". Promo text: "…MoniSplit prepares the expense, you check it, and your group sees who owes whom." (stays under 170 characters).

### L6. Gaps in the guidelines
- Evidence and fixes:
  - No section covers server-rendered pages or email (the worker's join page, guest report and OTP email), and that is exactly where H1 and H2 drifted. Add a §10b "Server-rendered pages" rule: use token-derived colours, the mark and the title format `… · MoniSplit`.
  - There is no rule for the brand name in hi/te. Practice keeps "MoniSplit" in Latin script, which is good, so codify it in §5.
  - There is no canonical microcopy list (see M6).
  - Stale reference: `src/brand.ts:29` says "The web copy in web/src/brand.ts must match", but no such file exists. The web imports `src/brand.ts` directly. Delete the sentence.
  - The §13 QA checklist doesn't include the invite page, guest report, Play feature graphic or share card. Add them.
