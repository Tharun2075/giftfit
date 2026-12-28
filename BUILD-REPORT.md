# BUILD REPORT - Giftfit

## Photo privacy and mock picture fix (2026-12-22)

89/89 checks pass on the production build (mock adapter; T16 uses live mode against a fake Clothsy), plus tsc, next build and brand-check.
- Correction to the notes below: "never stored by Giftfit" was wrong in mock mode. The mock wrote every selfie to our mock_images table and nothing deleted it. Selfies are now deleted when the gift leaves `fitting`, within 10 minutes at the latest, and old leftovers are purged at server start (T11, T12).
- Declining or erasing during an upload or a retry wait now stops the try-ons that have not started. Before, live mode still started every paid try-on. The gift is checked right before each POST /tryons and each selfie upload, SDK retries included (T16: its 10 close cases fail on 6410e18).
- Live-mode retention corrected: Clothsy's terms (section 5, read 2026-12-22) say 90 days and AI training, not only the 35 days in the images docs. The consent, declined, erased and expired texts now say so (T12). Mock texts are unchanged.
- The consent, declined and expired texts now depend on the mode sent by the server.
- Mock pictures are now a paper-doll collage: an opaque cut-out with a white edge and a small shadow, below the chin, never bent to the body (T13; the test fails on the old see-through rendering). When no face is found, the whole photo is shown smaller and the cut-out lies beside it, so a missed face is never covered (T13).
- A saved picture is named by the mode that made it (T1, T12).
- The stand-in finishes a shortlist one piece at a time (4.5 s apart), and the mock wait strip shows only what has happened. Live steps still follow the clock, because Clothsy reports no progress.
- Results the recipient deleted are called deleted on both screens.
- Every text that is true in only one mode (footer, page description, log intro, wait steps, speed, credits, captions, alt text, XMP label) is now chosen by mode in `lib/mode-copy.ts` (T12, T14). The caption and label notes below describe live mode.
- "15 to 30 seconds" and "Under 60 seconds end to end" are gone: neither had a source.
- Each new step's heading comes into view and takes the focus; mock pictures keep the whole head; the demo is Maya's gift of the white shirt, overshirt and grey linen henley to Arjun (T14).
- "Not deployed" below was true on 2026-12-14. The app has since been hosted in mock mode (README).

## v0.2b (round 2b, 2026-12-14)

Round 2b (security review of 84b3dcb): 31/31 browser checks pass, plus T8, tsc and brand-check.
- The result download is logged as the fixed path /result-download; URLs are scrubbed from NETWORK_ERROR notes, error messages and needs_review (scrubUrls in lib/clothsy.ts). T9 now also checks that no log row or response holds a result URL or a gift token.
- Erase/expiry race closed: fitting writes need the gift to still be fitting (EXISTS gate in fcas and the job_id write). closeGift() runs the gift CAS, rejects open fittings (GIFT_CLOSED) and wipes results in one libSQL write batch, gated on the CAS having won. Erase retries its CAS up to 5 times. New T2g uses the mock fault RESULT_SLOW (4 s late download) and expires the gift mid-download: nothing survives.
- README: the STAT slot is filled with the CivicScience line and the Finder impact line.

## Round 2 (84b3dcb)

STATUS: 29/29 browser checks pass on the production build (mock adapter), plus T8, tsc and brand-check. Not deployed, nothing outbound, no git remote.
Round 2 changes:
- Judge cut (MEDIUM) fixed: /api/log is per gift (`?token=` giver or recipient token, no gift_id column); the all-gifts view needs header x-admin-token == LOG_ADMIN_TOKEN (16+ chars, timingSafeEqual) and is off (404) when unset. The log note no longer carries image ids (lib/clothsy.ts). Test T9.
- Judge cut (LOW) fixed: the result download goes through loggingFetch in both modes (mock answers https://mock.clothsy.invalid/i/<id>). A failed download ends the fitting as rejected (RESULT_DOWNLOAD_FAILED) with needs_review set, so nothing stays stuck. Test T2f (fault RESULT_404).
- Shortlist: the giver picks 1-3 garments. One consent and one selfie upload, then one fittings row per garment (own CAS version, own key gf-<gift>-a<attempt>-g<idx>), with the creates run in parallel (Promise.all; the SDK retries 429 on the same key). The gift settles when every fitting has settled: at least one done means done, all rejected means a retake. The recipient picks one or "none" (CAS on the done gift); the giver sees only the results and the pick. Tests T1 (3 garments + pick), T2a (3 garments, double tap), T2e (one GARMENT_REJECTED, two done, 2 charges).
- Mock fix: the fault queue pop is now a compare-and-set, so parallel creates take one fault each (it had handed the same fault to all 3).
- README rewritten for judges (sequence diagram, real log excerpts, T1-T9 table, Limits). The `<!-- STAT -->` slot is left for the chair. Screenshots are in docs/, taken by the e2e run from the production build.
- Schema changed (gifts lost the per-try columns; new fittings table): delete data/ before running.
- Sandbox: sbx browse still cannot reach the host (round 1 note below), so the tests ran in own-browser htf-build over CDP, which was stopped afterwards.

# Round 1 notes - Giftfit v0.1 (2026-12-14)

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
- Clothsy API: lib/mock-clothsy.ts, an in-process fetch with the published HTTP shape. It covers /images, /tryons (key format, idempotent replay, consent check, credits, fault queue), GET /tryons/:id (pending, then success after MOCK_LATENCY_MS, charged once) and /account. The result picture is a garment-over-person composite (since 2026-12-22: `lib/sticker.ts`, captioned "Sample picture, not a real try-on").
- The real SDK (clothsy-ai 0.1.1) runs in both modes, so retries, timeouts and headers are the vendor's code. Switching to live: `CLOTHSY_MODE=live` + `CLOTHSY_API_KEY` (server env only). Live mode has NOT been run yet (no key).
- Fault injection and expiry for tests: /api/test, enabled only when GIFTFIT_TEST_HOOKS=1 and not live.
- Wrap it (checkout) has no store behind it: a press shows "Wrapped" and says nothing was bought.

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
- Garments: our own SVG renders (replaced since by 6 Pexels photos). Met API: 410 Gone. Openverse: noisy. See ASSETS.md.

## Order slips and conflicts to flag
- PITFALLS.md was written after the data layer, not before the build (the brief asked for before).
- (Replaced on 2026-12-22, see the top section.) Retention: IDEA says "30 d shared look / 90 d adult review", but the Clothsy docs only say uploads are deleted within 35 days and results last 24 h. The app shows the docs' numbers. The docs say nothing about vendor training, so the app only promises "no training by Giftfit".
- The Clothsy docs disagree on the poll limit (60/min per account vs 30/min per try-on). We poll at most once per 2.5 s per gift.
- The grievance contact is the address in the page footer (app/layout.tsx).

## Top 3 gaps against SCORE-SHEET (as of 2026-12-14; the garments are real photos since then, see ASSETS.md)
1. Technological Implementation (9 needs a measured p50 under 40 s over 10 fittings): no live run yet. When the key lands, run 10 live fittings and put p50 on /log and in the README.
2. Potential Impact / Quality of Idea: the README has no sourced number for the gift moment (unwanted gifts and returns), and the journey uses the API once. A second call per journey (e.g. a size or colour alternate, or the giver comparing 2 garments) would hit the "more than once" mark.
3. Design: the garments are flat placeholders. Live results will look weak and the video needs real product photos with licences. There is also no deployed phone link yet, and the "finish on a phone in under 60 s" check has not been run on a real phone.
