# Promo video: assets and where to show them

Status 2026-11-08: videos (28 s, share slide first) made. Website section built on branch `promo-video-web`:
signed-out Home only, files in `web/public/promo/monisplit-v1-{en,hi,te}.{mp4,jpg}`, component
`web/src/components/PromoVideo.tsx`. Not deployed. Help stays video-free: videos were removed from Help on
purpose in #103 (57906fd), and `web/test/help.test.tsx` guards that.

## Assets (local, not in the repo)

`~/Downloads/monisplit-marketing-footage/`:

- `monisplit-promo.mp4`, `monisplit-promo-hi.mp4`, `monisplit-promo-te.mp4`: 28 s, 1080x1920, 30 fps,
  no audio, about 5 MB each. Intro card, 9 feature slides (share first), outro card with monisplit.com.
- Screenshots: English in the folder root, Hindi in `hi/`, Telugu in `te/`. Android (SM-S948U1), reviewer demo
  account (Goa Trip, Sample trip), status bar cropped. No personal data.
- Scripts: `capture.py` (drives the app over adb in the current app language), `make_video.py LANG SHOTS ICON
  OUT` (renders the video), `textpng.swift` (CoreText text renderer: Pillow here has no raqm, so it cannot
  shape Devanagari or Telugu; build with `swiftc -O textpng.swift -o textpng`).

## Before publishing

1. Native-speaker review of the hi/te captions (`TEXT` in `make_video.py`). The app's own hi/te strings are
   still marked pre-release, so the screenshots carry the same caveat.
2. Share slide: done. Captured by sending an `android.intent.action.SEND` text intent straight to
   `com.trekcents.app/.MainActivity` over adb (no system share sheet, which shows personal contacts).
   The hi/te captions are also in `web/src/i18n/webResources.json` (the transcript); keep both in step.
3. Music, if wanted, from a track with a clear licence.
4. Web copies (done): 720x1280, `-crf 28`, no audio track, about 1.4 MB each, poster JPEG from the share slide.

## Website (web/, served by the Worker from web/dist)

Self-host under `web/public/promo/`. The CSP is `default-src 'self'` with no `media-src`, so same-origin video
works with no header change. A YouTube or Vimeo embed would need CSP changes and adds a third party that
sees visitors (`docs/DATA_INVENTORY.md` + `PRIVACY_POLICY.md` update); avoid it.

Use `<video controls playsinline muted preload="none" poster=...>`, picking the file by the current i18n
language. Click to play, no autoplay: many visitors are on mobile data. Add `/promo/*` to `_headers` with a
week-long cache like `/ocr/*`, and put a version in the filename when re-cutting.

Where, in order:

1. Signed-out Home (`web/src/routes/Home.tsx`, the `state.status === 'out'` branch): the video IS the hero
   visual (owner, 11-08: scrolling past static pictures to reach it made no sense). Wide screens: beside the
   headline and pitch, at most 72vh tall. Phones: right under the headline, at most 56svh, so headline and video
   share the first screen (checked 360x740 and 390x844 in en/hi/te). `CaptureHeroDemo` and the separate tour
   section are gone.
2. `/get` (`web/build/getPage.ts`, static): not done. Phones are redirected straight to the store, so only
   desktop visitors would see it.
3. Help: not done, see Status (#103 removed videos from Help).

Cleanup found on the way: `web/public/tutorials/*.mp4` (6 clips, 3 MB, Oct 2026) are referenced nowhere but
ship with every deploy. Wire them into Help next to the tour or delete them.

## App

Don't bundle the mp4s (3 x 5 MB in every APK/IPA) or add `expo-video` just for this.

Help is out (#103 removed videos and `expo-video` from the app on purpose). If anything, a "See how it works"
link on first run (no groups) that opens the website with `Linking.openURL`. Low priority: the sample group
already covers this.

## Found while capturing (app bugs, not fixed)

- Hindi share screen ("MoniSplit में जोड़ें"): the primary button reads only "खर्च" (should be "खर्च जोड़ें"),
  and the summary line keeps "Food & drinks" in English. Telugu shows the full button text.

## Store listings

- Google Play: the promo video field takes a YouTube URL only (unlisted is fine). This is the one place
  YouTube is worth it; nothing is embedded on our site.
- App Store: an app preview has strict rules (15-30 s, exact device resolutions, footage captured from the
  app). The framed, captioned cut probably doesn't qualify. Check Apple's current spec before cutting one,
  and capture it on iPhone (HV) after the 1.0 review is done.
