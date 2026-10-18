# MoniSplit Brand Guidelines

**Version:** 1.0  
**Status:** Canonical for product, web, app-store creative and operations surfaces.

## 1. Brand idea

MoniSplit makes shared expenses feel lighter.

The brand should communicate:
- people sharing
- financial clarity
- ease rather than accounting complexity
- trust without looking like a bank
- global usefulness without country-specific money symbols

The product should feel calm, modern, friendly and precise.

## 2. Messaging hierarchy

Use one hierarchy instead of inventing a new tagline for each surface.

### Brand promise

> **Shared expenses, without the work.**

Use in:
- web chrome/subtitle
- sign-in/onboarding
- app-store supporting copy
- company/about material

### Acquisition hero

> **Stop entering expenses. Just share them.**

Use in:
- public website hero
- launch creative
- social cards
- app-store screenshots where Share-to-MoniSplit is being demonstrated

### Product explanation

> Share a payment or screenshot to MoniSplit. MoniSplit prepares the expense, and you decide what gets added.

Never imply that MoniSplit silently adds financial records.

### Functional payoff

> **Spend together. Settle clearly.**

Use as supporting copy after the capture story, not as the primary differentiator.

## 3. Logo and mark

The canonical source is:

`assets/brand/monisplit-mark.svg`

The mark represents:
- two people
- an abstract M
- two sides of a shared expense
- connection without currency-specific symbolism

### Geometry

Do not redraw the people independently. Keep:
- the 1024 × 1024 construction grid
- symmetrical heads
- mirrored body/arm geometry
- the center slash split: the arms meet at (512, 598) and a 28-unit slanted slash (from about (534, 480) to (482, 660)) separates the white and cyan figures. Draw it with the two clip polygons in `assets/brand/monisplit-mark.svg`, not by hand-drawing a gap
- the rounded-square tile

The slash is the ownable detail: it makes the meeting point read as an M and as a split bill. It must stay visible at 64 px and above; below 32 px use the micro-mark.

### Clear space

Minimum clear space around a standalone mark: **one head radius** on every side. On the 1024 grid the head radius is 73 units, so clear space is **7% of the tile width** (about 4 px on a 56 px tile, 7 px on a 100 px tile, 36 px on a 512 px tile).

Around the wordmark, keep **half the height of the M** (half the cap height) clear on every side. When the mark and wordmark sit side by side, the gap between them is one stem width of the M.

### Minimum sizes

- favicon/micro mark: 16 px uses the simplified micro-mark (`web/public/favicon-16.png`: two bold figures, no arms), because the full mark reads as an "H" at that size. Never shrink the full mark below 32 px
- product header: >= 30 px
- normal UI branding: 36–64 px
- app-store master: 1024 px

Do not add shadows, outlines or extra symbols inside the mark unless the entire asset family is intentionally regenerated.

### Important asset rule

Do not change vector geometry in only one surface. If the mark geometry changes, regenerate and review all of:
- iOS/App Store icon
- Android legacy/adaptive/monochrome icons
- splash
- favicon 16/32/64
- PWA 192/512
- Apple touch icon
- OpenGraph/social image
- in-product React Native mark
- web SVG mark
- admin favicon

Brand consistency is more important than a small isolated logo tweak.

## 4. Core brand colors

These are identity colors, not all-purpose semantic UI colors.

| Name | Hex | Role |
|---|---|---|
| Moni Blue | `#1330D4` | primary brand/action |
| Moni Blue Top | `#2648E2` | icon gradient start |
| Moni Deep | `#0E24B0` | icon gradient end/depth |
| Moni Cyan | `#60CDD6` | secondary identity accent |
| Moni Ink | `#0E1436` | dark brand text |
| Moni Paper | `#F4F7FE` | cool light brand surface |
| Moni White | `#F7F8FC` | mark/light element |

Code source of truth: `src/brand.ts`.

### UI color rule

Brand colors and semantic UI colors are related but not identical.

Blue means:
- primary action
- selection
- links
- active navigation
- brand authority

Cyan means:
- secondary brand accent
- informational decoration
- avatars
- non-interactive highlights

Green means:
- success
- positive financial state
- receivable/settled confirmation when appropriate

Do not use bright Moni Cyan as body text merely for branding. Accessible UI cyan may be darker in light mode.

## 5. Wordmark

The product name is always written:

> **MoniSplit**

Capital M and S. No spaces.

Marketing/web may distinguish the compound name visually:
- `Moni` in Moni Ink
- `Split` in Moni Blue

Do not change the spelling to:
- Monisplit
- Moni Split
- MONISPLIT in normal prose
- TrekCents

### Wordmark asset

For marketing, store graphics, email and press use the outlined wordmark, not typed text:
- `assets/brand/monisplit-wordmark.svg`: light backgrounds. The M is Moni Ink and Moni Cyan, `oni` is Moni Ink, `Split` is Moni Blue.
- `assets/brand/monisplit-wordmark-reversed.svg`: dark or Moni Blue backgrounds, in white and Moni Cyan.

The M is built from the icon: two round-capped stems, arms that meet at the center, and the same slash split between the white and cyan figures. The rest of the letters are Helvetica Neue Bold outlines, so the file needs no font. Bright Moni Cyan is decorative here, so do not use the wordmark at small sizes on light backgrounds where the cyan half would be hard to see; use the mark instead.

System fonts remain the product UI typography. A special display font is not required for daily application UI.

## 6. Typography

Use system-native UI typography for speed, accessibility and global script support.

Preferred web stack remains:
- system-ui
- Segoe UI
- Noto Sans
- Noto Sans Devanagari
- Noto Sans Telugu

Brand distinction should come from:
- hierarchy
- spacing
- weight
- the mark
- wordmark treatment
- copy

not from sacrificing readability for a decorative font.

## 7. Voice

MoniSplit sounds:
- calm
- plainspoken
- helpful
- precise
- non-judgmental

Prefer:
- “You owe Ravi $42.50”
- “You get back ₹2,350”
- “Nothing is added until you approve it.”
- “Saved on this phone.”

Avoid:
- financial jargon when plain language works
- hype such as “revolutionary”
- surveillance-like language such as “we track your spending”
- implying MoniSplit moves money
- implying AI or OCR is infallible

## 8. Product storytelling

The preferred public story is:

1. **Share it** — send a payment or screenshot from the phone.
2. **Check it** — MoniSplit prepares the expense; the user reviews it.
3. **Split it** — everyone gets a clear shared record.

The website should demonstrate a product moment, not only explain “create group / add expense / settle”.

## 9. Light and dark usage

The mark may remain on its blue tile in both light and dark themes.

Do not invert the figures.

The blue tile creates a stable recognition anchor across themes.

| Surface | Mark | Wordmark |
|---|---|---|
| Light UI (Moni Paper `#F4F7FE` or white) | Blue tile as is | `monisplit-wordmark.svg` |
| Dark UI (`#0A0E24`, `#121A3A`) | Blue tile as is; keep the clear space so the tile edge stays visible | `monisplit-wordmark-reversed.svg` |
| Moni Blue `#1330D4` background (splash, OG card) | Blue tile as is. It is slightly lighter at the top, so keep a hairline of clear space | `monisplit-wordmark-reversed.svg` |
| Photos or busy backgrounds | Blue tile as is, never the figures alone | Place on a Moni Ink or Moni Blue panel |
| Single-colour print or Android themed icon | Figures only, one colour (`assets/android-icon-monochrome.png`) | Set the whole wordmark in Moni Ink or white |

## 10. Admin and internal tools

Admin surfaces should be visibly MoniSplit but intentionally restrained.

Required:
- MoniSplit name
- mark/favicon
- core blue
- clear environment label

Not required:
- marketing hero copy
- decorative gradients
- consumer animation

Operational clarity wins over brand flourish.

## 11. Social/OpenGraph creative

Preferred 1200 × 630 composition:

- MoniSplit mark/wordmark
- “Stop entering expenses. Just share them.”
- one compact Share-to-MoniSplit review example
- generous Moni Paper/Blue space
- no tiny feature checklist

Social creative should communicate the unique capture experience in under two seconds.

## 12. Misuse

Do not:
- add currency symbols to the logo
- add hands/coins/receipts around the mark
- use random blue/cyan variants
- recolor each figure by country
- stretch the mark
- put text inside the app icon
- add glossy 3D effects to only one platform
- use a different tagline on every surface
- expose the internal TrekCents name publicly

## 13. Brand QA checklist

Before a public release, check:
- icon at 16, 32, 64, 192, 512 and 1024 px
- light/dark web header
- native sign-in
- native Home
- Android adaptive icon masks
- Android monochrome icon
- iOS icon and splash
- PWA install icon
- social preview
- email/OAuth visible product name
- admin favicon/title
- English/Hindi/Telugu layout length

## 14. Brand decision rule

When choosing between “more branded” and “easier to understand”, choose clarity.

MoniSplit earns long-term brand equity by making shared expenses feel effortless and trustworthy, not by decorating every screen.
