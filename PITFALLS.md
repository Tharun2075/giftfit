# PITFALLS - Giftfit (Clothsy try-on API + Next.js 16 on Vercel free tier)

Researched 2026-12-14 from the vendor docs and platform docs. Each line: pitfall | source | how it shows up | how we avoid it | test.
Note: written after the scaffold and data layer, before the UI and tests (order slip, logged in BUILD-REPORT).

## Clothsy AI API

| # | Pitfall | Source | Shows up as | Avoid | Test |
|---|---|---|---|---|---|
| C1 | Idempotency-Key is REQUIRED on POST /tryons (8-128 of `A-Za-z0-9_-`); a fresh key on retry starts and charges a second try-on | https://clothsyai.fabricvton.com/docs/api/endpoints/create-try-on | 400 MISSING_IDEMPOTENCY_KEY, or double charge | One key per piece and attempt `gf-<giftId>-a<n>-g<idx>`, stored on the fitting row before the call; SDK reuses it on its own retries; crash resume re-sends the same key | T2c |
| C2 | `consent` must be literally `true`; it is our legal statement the person is an adult who agreed | create-try-on page; https://clothsyai.fabricvton.com/docs/api | 403 CONSENT_REQUIRED | Server refuses before any Clothsy call unless the gift row has consent_at + consent_adult=1 | T3 |
| C3 | PERSON_PHOTO_REJECTED / IMAGE_REJECTED are 422 and must NOT be retried unchanged | https://clothsyai.fabricvton.com/docs/api/errors | Endless retry loop, wasted calls | Map to state `rejected` with the API's reason; recipient gets a retake prompt; retake uses a new key | T2b |
| C4 | Retry only 429/500/502/503 (+network), honour Retry-After, back off 1/2/4 s | errors page "Retrying safely" | Burst of 429s, or giving up too early | Official SDK `maxRetries: 2` (it waits Retry-After); every attempt logged with its key | T2c |
| C5 | A try-on can fail AFTER 202: poll returns HTTP 200 with `status: "failed"` | https://clothsyai.fabricvton.com/docs/api/endpoints/get-try-on | Treating 200 as success, blank result | Branch on `status`, not HTTP code; failed -> `rejected` with `message` | code path in lib/gifts.ts advance() |
| C6 | Poll limit: 30/min per try-on (errors page) vs "60 a minute" per account (get-try-on page) - docs disagree | errors page vs get-try-on page | 429 when two phones both poll | Server polls Clothsy at most once per 2.5 s per piece, claimed by a conditional UPDATE; phones poll OUR route, not Clothsy | review |
| C7 | Start limit 12 try-ons/min per account, shared with /tryons/sync | errors page "Rate limits" | 429 RATE_LIMITED in a judge burst | Retry with same key; credits note in README | T2c |
| C8 | resultUrl is public to anyone with the URL and lives 24 h | get-try-on page | Leaking a result link; dead image next day | Never hand resultUrl to clients; server copies bytes, burns caption, serves via token route; result expires at 24 h | T2d |
| C9 | XMP AI label is stripped by any re-encode/resize; no visible watermark is offered | https://clothsyai.fabricvton.com/docs/api/ai-label | Unlabelled AI image after our caption step | Live: store and serve the file byte for byte, caption on the page + alt text. Mock: burn the caption and write our own XMP via sharp `withXmp` | T1 (caption and label) |
| C10 | Images: JPEG/PNG only, <= 4 MB; URLs must be public HTTPS, default port, no redirects, < 12 s | create-try-on "Rules for image URLs"; https://clothsyai.fabricvton.com/docs/api/images | IMAGE_DOWNLOAD_FAILED on localhost garment URLs; 413 on phone photos | Upload both person and garment via POST /images (free, id valid 24 h, cached 23 h for garments); browser shrinks selfie to 1600 px JPEG | T1 |
| C11 | Uploaded img_ ids can be up to 600 chars and expire after 24 h | images page "Limits" | Truncated ids; INVALID_IMAGE_ID next day | TEXT columns; garment id cache refreshes 1 h before expiry | review |
| C12 | Clothsy keeps the photo and result of each API try-on for 90 days and, from 22 December 2026, trains its AI on them; also when the try-on fails or is refused; uploads no try-on uses go within 2 days; their shopper privacy notice does not cover API use. The terms changed on 2026-12-22, and the time for unused uploads was 35 days until then | https://clothsyai.fabricvton.com/tos section 5 "Images kept for review"; images page "Privacy and deletion" (read 2027-01-01) | Wrong retention promise on our page | In live mode the recipient page says all of this before consent, and the closed screens repeat it with our contact (`lib/mode-copy.ts`). Read the terms again before switching to live | T12 (live wording), T1 (mock wording) |
| C13 | Key must never reach a browser; NEXT_PUBLIC_ would inline it | https://clothsyai.fabricvton.com/docs/api/nextjs ; node_modules/next/dist/docs/app/guides/environment-variables.md | Key in client bundle = auto-fail | `import "server-only"` on every module that touches the SDK; no NEXT_PUBLIC_ var; SDK itself refuses to run in a browser | T8 |
| C14 | Send `title` (<=120 chars) for better placement | create-try-on page | Worse fit | Garment title sent on every create | review |

## Next.js 16 / Vercel free (Hobby)

| # | Pitfall | Source | Shows up as | Avoid | Test |
|---|---|---|---|---|---|
| V1 | Vercel function filesystem is read-only except ephemeral /tmp; a SQLite file does not persist or share across instances | https://vercel.com/docs/functions/limitations | Gift state lost / two instances disagree | libSQL client: local `file:` SQLite in dev, Turso `libsql://` URL on Vercel (same SQL, same CAS) | not run: the demo is hosted on Render (below) |
| V2 | Request body limit 4.5 MB by default | https://vercel.com/docs/functions/limitations | 413 FUNCTION_PAYLOAD_TOO_LARGE on raw phone photos | Client-side resize to <= 1600 px JPEG before upload | T1 (fixture) |
| V3 | Max duration on Hobby with Fluid compute: 300 s | https://vercel.com/docs/functions/limitations | Long sync waits | No long waits: create returns at once, progress is lazy polling on status reads; `maxDuration = 60` on the fit route | review |
| V4 | `params` in route handlers and pages is a Promise in Next 15+ | node_modules/next/dist/docs/app/api-reference/file-conventions/route.md | Type errors / undefined params | `await ctx.params` everywhere | build |
| V5 | create-next-app 16 enables `cacheComponents` by default | generated next.config.ts; node_modules/next/dist/docs/app/getting-started/caching.md | Stale or prerendered gift pages | Turned off: every gift page is live | build route table shows ƒ |
| V6 | sharp and libsql are native; must not be bundled | node_modules/next/dist/docs/app/api-reference/config/next-config-js/serverExternalPackages.md | Build/runtime "cannot find module" | Listed in `serverExternalPackages` (already defaults) | build |
| V7 | Background work after the response is not guaranteed on serverless | https://vercel.com/docs/functions/limitations | Fitting never finishes if polled in a detached promise | No background jobs: each status read may advance the gift (claim-then-poll) | T1 |
| V8 | Cross-instance races on the same gift (two phones) | design | Two API calls / two charges | Compare-and-set on `version`; loser re-reads | T2a |
| R2-1 | Parallel try-on creates (shortlist) race on any read-then-write queue or counter | own test T2e | All 3 garments got the one injected fault | Pop with a compare-and-set (`UPDATE ... WHERE v=<old>`); each fitting has its own CAS version and key | T2e |
| R2-2 | A request log keyed only by time leaks other users' gifts and image ids | code judge r1 | Anyone could read every gift's calls | Scope by gift token; admin header for the all-gifts view; no image ids in notes | T9 |
| R2-3 | resultUrl download can fail (expired or 404) after the job succeeded | code judge r1 | Gift stuck in fitting | Download goes through the logged fetch; failure means rejected + needs_review | T2f |
| R2-4 | The resultUrl is a bearer link: logging it (or an error string holding it) leaks the picture | security review r2 | Anyone with log access opens the result | Log a fixed path; scrub URLs from every stored error text | T9 |
| R2-5 | A slow result can land after the gift was erased or expired | security review r2 | Deleted picture comes back | Fitting writes gated on gift state; close = one transaction (CAS + reject open fittings + wipe) | T2g |
| R3-1 | A close stops our writes, not our requests: work already waiting on a slow upload, or inside the SDK's own retry wait, carries on | code judge r3 | Declined or erased during the upload, and the paid try-ons still start with `consent: true` | `giftClosed` in `lib/clothsy.ts` checks the gift right before every POST /tryons and every selfie upload leaves, SDK retries included; `startFit` stops when the image id was not saved | T16 |
| R3-2 | The docs and SDK 0.1.1 we checked have no call to delete an upload or cancel a try-on | images page; node_modules/clothsy-ai/dist/client.d.ts | A selfie that arrives after a close stays at Clothsy until its automatic deletion | Drop the image id and never use it; README says so; no invented DELETE call | T16 (id not stored) |

## Public demo host: Render free web service (chosen 2026-12-14)

Why Render: a real Node server (API routes, sharp and libsql native binaries work unchanged), account and API key already held, free plan with no card. Cloudflare was ruled out (no Workers+Pages deploy token on our account, and sharp does not run on Workers); Vercel + Turso needs two new logins.
Sources: R1=https://render.com/docs/free  R2=https://render.com/docs/web-services  R3=https://render.com/docs/node-version  R4=https://api-docs.render.com/reference/create-service

| # | Pitfall | Source | Shows up as | Avoid | Test |
|---|---|---|---|---|---|
| D1 | API create without `"plan":"free"` makes a PAID instance | R4 | Bill / card prompt | Always send plan free, read back `serviceDetails.plan == "free"`, delete at once otherwise | deploy script check |
| D2 | Disk is ephemeral: restart, redeploy and the 15-min sleep wipe `data/giftfit.db` | R1 | Old gift links answer "not found" after a sleep | Accepted for a mock demo: schema is created on first use; README says demo gifts reset. Durable state = Turso `DATABASE_URL` later | canary flow on a fresh instance |
| D3 | Free service sleeps after 15 min idle; first hit takes ~1 min | R1 | Judge sees Render's waking page | README note; warm the URL before judging | open URL cold |
| D4 | 512 MB RAM: Next 16 build or runtime can run out of memory | R1 | "Ran out of memory" build/instance restart | Build with `NODE_OPTIONS=--max-old-space-size=460`; mock renders are small | deploy log |
| D5 | Must listen on 0.0.0.0:$PORT; never pass the public hostname to `next start` | R2 | "No open ports detected" | `next start` reads `PORT` itself | deploy log |
| D6 | Node version drifts if not pinned | R3 | Build differences vs local | `.node-version` = 24.22.1 and env `NODE_VERSION` | deploy log |
| D7 | Native binaries (sharp, libsql) must match linux-x64 | lockfile | "Cannot find module @img/sharp-linux-x64" | Lockfile already lists `@img/sharp-linux-x64` and `@libsql/linux-x64-gnu`; build runs `npm ci` on Linux | canary result image renders |
| D8 | Test hooks or a live key on the public site | own rule | Fault injection open to strangers / key spend | Env has only CLOTHSY_MODE=mock, LOG_ADMIN_TOKEN, NODE_VERSION; GIFTFIT_TEST_HOOKS and CLOTHSY_API_KEY unset; `/api/test` must answer refused | curl /api/test after deploy |
| D9 | Public-repo deploy has no auto-deploy | R2 | Push does not update the site | `autoDeployTrigger: "off"`; redeploy with POST /v1/services/{id}/deploys | - |
| D10 | Render terminates TLS; client IP only in X-Forwarded-For | R2 | Any per-IP limit sees one proxy IP | App has no per-IP limits today; do not add one keyed on the socket IP | review |

## Photo handling (added 2026-12-22)

| # | Pitfall | Source | Shows up as | Avoid | Test |
|---|---|---|---|---|---|
| P1 | A mock that plays the vendor's storage still stores real visitors' photos in our database | our own mock_images table | The page says "not stored" while the photo stays for good | Trigger in lib/db.ts deletes the photo when the gift leaves `fitting`; sweep() enforces the 9 minute limit; wording comes from lib/mode-copy.ts by mode | T11, T12 |
| P2 | SQLite keeps deleted bytes in free pages and in the WAL; the libsql client pools connections, so a PRAGMA reaches only one of them | measured with a marker photo | A deleted photo can still be read from the file | `concurrency: 1`, `secure_delete=ON`, `journal_mode=DELETE`, VACUUM after purging the old table | T11 file search |
| P3 | sharp `fit: contain` with a transparent background keeps the input format; JPEG drops the alpha | seen in the mock results | Black bars beside the garment | `.png()` before `.toBuffer()` | T13 |
| P4 | One text for both modes: footer, captions, wait steps, speed and credit lines written for live mode also show on the mock site | footer "Try-on by Clothsy AI", "Fitted in N s" | The page credits Clothsy AI, or a speed, for our own stand-in | Every mode-dependent text lives in lib/mode-copy.ts; pages call connection() so the mode is read at request time, not at build time | T12, T14, T1 |
| P5 | sharp `fit: cover` crops the middle, so tall phone photos lose the head | seen while filming | Headless mock result | `lib/sticker.ts` keeps the top edge of the photo and only crops at the feet, after autoOrient(); with no face found it keeps the whole photo | T14 |
| P6 | A one-page flow keeps the scroll position when its step changes | seen while filming | The new heading is off-screen | `useStepFocus` and a `data-step` heading in every step | T14 |
| P7 | pico's current `core/facefinder` cascade is a newer format than picojs reads: no error, just no faces | our own test, nenadmarkus/pico and picojs | No face is ever found, so every sticker lands beside the photo | Use the cascade from pico commit c2e81f9 (`rnt/cascades/facefinder`), kept in lib/pico | T13 (sticker starts just below the chin) |
| P8 | sharp runs `threshold` before `blur` in one pipeline, whatever the call order | our own test, sharp 0.35.6 | A glow instead of a clean cut line | Threshold in a separate step (`lib/sticker.ts`) | T13 (even edge) |
| P9 | The face finder only knows upright faces: a head tilted 15 degrees or more, or cut by the photo's edge, is missed, and any guessed place for the garment can cover it | our own test with drawn faces; turning the photo back needs many angles at about 90 ms each | The sticker covers the person's face | No guess: with no face found, the whole photo is shown smaller and the sticker lies fully outside it (`besidePhoto` in lib/sticker.ts) | T13 (missed faces) |
| P10 | A fixed download name says "AI try-on" for a sample picture too | code review | A saved mock picture is mislabelled | The name comes from lib/mode-copy.ts, by the label inside the picture itself, so it stays right after a mode switch | T1, T12 |
| P11 | When a long step is replaced by a short one, the browser stays at the end of the page | code review | The footer flashes before the heading scrolls in | `useStepFocus` starts at the heading before the first paint | T14 |
| P12 | A photo made smaller to an odd width cannot sit in the middle of an even page: one margin is 1 px wider | T13, 79 px changed at the photo edge | The picture is half a pixel off centre, and a pixel check reports changes | `lib/sticker.ts` rounds the photo to an even width | T13 |
| P13 | Stored gifts keep garment ids; an id taken out of the catalogue broke the gift page, and refusing the whole link would also have blocked deletion | code review | A server error on an old link, or a recipient who cannot delete a selfie | Only showing, fitting and picking check the catalogue (`unavailable` in `lib/gifts.ts`); erase, decline and the clean-up never do | T15 |
