# BUILD REPORT - Giftfit v0.1 (2026-12-14)

STATUS: working end to end on localhost with the MOCK Clothsy adapter. 19/19 automated checks pass. Not deployed, nothing sent outbound, no git remote.
Kind: SELL (contest entry). Code: this folder, git repo with no remote.

## Test results (run 2026-12-14, `next start` production build, Chromium via own-browser htf-build over CDP)
Full output: test-results/e2e.out (gitignored, with screenshots t1-giver.png, t1-recipient.png, t2b-retake.png, log-viewer.png).
- T1 PASS: two browser contexts (desktop giver + mobile recipient). Giver makes the link, recipient consents, uploads the generated fixture, and the result with the caption shows on BOTH screens in 8.8 s (mock latency 5 s). The log shows exactly 1 POST /tryons, consent=true, key gf-<giftId>-a1, status 202. The result JPEG carries our XMP AI label; the alt text says AI-generated and may differ.
- T2a PASS: two devices tap consent 46 ms apart and both upload. Result: 1 POST /tryons, 1 person upload, 1 charge (compare-and-set on version; the loser gets 409 and polls).
- T2b PASS: PERSON_PHOTO_REJECTED shows a retake prompt with the API reason ("Please use a clear photo of one adult person.") plus how-to tips. The retake uses a new key (-a2) and is charged once.
- T2c PASS: 429, 429, 202 on the SAME key (SDK retries honour Retry-After). 1 charge, 1 credit spent; retries show as "retry 1/2" in /log.
- T2d PASS: after expiry, state is expired, the UI says "This fitting has expired", and both result URLs return 410 JSON (54 B, no image bytes). The stored blob is nulled.
- T3 PASS: fit without consent gives 403 CONSENT_REQUIRED with ZERO adapter calls. adult=false is refused. Giver JSON has no image ids or selfie fields. Guessed giver URLs (selfie/photo/person/upload/original) return 404. The gifts table has no selfie column (person_image_id is nulled after done).
- T8 PASS: built with a sentinel key. `grep -rl` over .next/static finds 0 hits for "CLOTHSY_API_KEY" and 0 for the sentinel value (0 in all of .next). The source has no NEXT_PUBLIC_ anywhere. Every SDK module imports "server-only".
- Also: tsc --noEmit clean, and `brand-check` PASS (39 files, 35 colour literals, all from BRAND.lock).

## Sandbox note
`sbx browse --url http://192.168.1.2:PORT` failed: the box cannot reach the host (ERR_ADDRESS_UNREACHABLE). `sbx serve` would need Linux builds of sharp/libsql, and the box has no internet. So, as the brief allows, I fell back to `own-browser start htf-build` (headless) and stopped it afterwards. sbx did not exit 4; the failure was a network problem.

## What is mocked
- Clothsy API: lib/mock-clothsy.ts, an in-process fetch with the published HTTP shape. It covers /images, /tryons (key format, idempotent replay, consent check, credits, fault queue), GET /tryons/:id (pending, then success after MOCK_LATENCY_MS, charged once) and /account. The result picture is a garment-over-person composite tagged "MOCK RENDER".
- The real SDK (clothsy-ai 0.1.1) runs in both modes, so retries, timeouts and headers are the vendor's code. Switching to live: `CLOTHSY_MODE=live` + `CLOTHSY_API_KEY` (server env only). Live mode has NOT been run yet (no key).
- Fault injection and expiry for tests: /api/test, enabled only when GIFTFIT_TEST_HOOKS=1 and not live.
- Wrap it (checkout) is a button with no store behind it.

## Design decisions
- State machine: created, consented, fitting, done, rejected, expired, plus a 7th state, `declined`, for the one-tap no (outside the brief's list, on purpose). Every move is `UPDATE ... WHERE id=? AND version=? AND state=?`.
- Database: libSQL (SQLite file locally; on Vercel, a Turso libsql:// URL with the same SQL). Why: real compare-and-set in SQL, a free tier, and Vercel's filesystem is read-only. Upstash Redis was rejected because CAS there needs Lua scripts.
- Selfie: streamed straight to Clothsy POST /images and never stored by Giftfit; only the img_ id is kept until done. The giver only ever gets our captioned copy through a token route; the vendor resultUrl never reaches a browser.
- Polling: no background jobs (serverless-safe). A status read claims a poll slot (at most 1 per 2.5 s per gift) and advances the gift. A crash between claim and create resumes after 15 s with the SAME key. needs_review is flagged after 5 min pending or on a non-transient error, and shown on /log.
- Unwrap reveal: GSAP, 550 ms, skipped under prefers-reduced-motion. It is the only effect.
- Logo: logo-mark.svg turned up during the build, so the header uses it, with the tile as favicon.

## REUSE / home-made parts (with the replacement rejected)
- Vendor SDK clothsy-ai (MIT) for every call. Its createTryOnRoute/TryOnButton were rejected: they are single-party, with no consent hand-off and no per-attempt log.
- next 16.5.1 (MIT), sharp 0.35.6 (Apache-2.0: caption + XMP), @libsql/client 0.18 (MIT), gsap 3.15.1 (standard no-charge licence), playwright 1.66 (Apache-2.0), fonts OFL via next/font.
- Home-made:
  - state machine lib/gifts.ts: XState was rejected, overkill for 7 states, and the DB CAS is the real guard;
  - mock server lib/mock-clothsy.ts: MSW was rejected because one fetch injection into the SDK is enough;
  - logging fetch lib/clothsy.ts: the SDK has no hooks, and OpenTelemetry is too heavy for a viewer page;
  - progress strip, caption band, demo iframes, log table: plain UI with no library that fits.
- Garments: our own SVG renders. Met API: 410 Gone. Openverse: noisy. See ASSETS.md.

## Order slips and conflicts to flag
- PITFALLS.md was written after the data layer, not before the build (the brief asked for before).
- Retention: IDEA says "30 d shared look / 90 d adult review", but the Clothsy docs only say uploads are deleted within 35 days and results last 24 h. The app shows the docs' numbers. The docs say nothing about vendor training, so the app only promises "no training by Giftfit".
- The Clothsy docs disagree on the poll limit (60/min per account vs 30/min per try-on). We poll at most once per 2.5 s per gift.
- The grievance contact is a placeholder: privacy@giftfit.example.

## Top 3 gaps against SCORE-SHEET
1. Technological Implementation (9 needs a measured p50 under 40 s over 10 fittings): no live run yet. When the key lands, run 10 live fittings and put p50 on /log and in the README.
2. Potential Impact / Quality of Idea: the README has no sourced number for the gift moment (unwanted gifts and returns), and the journey uses the API once. A second call per journey (e.g. a size or colour alternate, or the giver comparing 2 garments) would hit the "more than once" mark.
3. Design: the garments are flat placeholders. Live results will look weak and the video needs real product photos with licences. There is also no deployed phone link yet, and the "finish on a phone in under 60 s" check has not been run on a real phone.
