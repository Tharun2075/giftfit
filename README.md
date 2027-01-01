# Giftfit

**What `/demo` plays:** one gift from Maya to Arjun with three real Clothsy AI try-ons, recorded on 1 January 2027. You say yes as Arjun, send his AI-generated selfie, wait the measured time, and pick a favourite. Then you see the try-ons and the pick on Maya's phone. It is a replay and every picture says so: nothing is sent to Clothsy AI, no credit is used, and no photo of yours is needed.

**What makes this gift flow different:** the giver sees the try-ons and the answer before paying.

**Hosted demo: https://giftfit-27k1.onrender.com** It runs this version in live mode, with a daily limit on real try-ons. Open `/demo` for the recorded gift. Free hosting: the first visit after 15 idle minutes shows the host's own loading screen for up to a minute, then the page opens by itself, and demo gifts reset when the server sleeps.

**Live and sample mode.** The code calls Clothsy AI through the official `clothsy-ai` SDK, and a normal gift has one of two modes. In sample mode a stand-in inside Giftfit's own server answers, and every picture is captioned "Sample picture, not a real try-on". In live mode Clothsy AI makes the pictures. The mode belongs to each gift, so one gift never mixes live and sample pictures. When live try-ons are used up or not available, new gifts are sample gifts and the page says why. Only `/demo` can make a recorded gift: a normal gift never becomes one, and a failed live gift never falls back to it. On `/demo`, "Use my own photo instead" makes a normal gift.

**The recording:** the three files in `public/recorded/` are byte for byte what Clothsy AI sent, with its AI label inside. They come from one gift that we played through Giftfit in live mode on 1 January 2027: one selfie, these three pieces. `recorded.json` lists each file with its garment, start time and seconds from sending the selfie to the ready answer (9.2, 6.4 and 12). This gift is not one of the 18 try-ons measured below. Deleting a demo gift removes the gift. The recorded pictures are part of the app and stay.

**Measured on the real Clothsy API, 1 January 2027:** 18 try-ons, made from 3 AI-generated photos (a man's selfie, a man full length, a woman to the hips) and 6 garments.

- **Finished:** 18 of 18, with 0 errors, for 18 credits.
- **Time from start to ready:** median 12.2 s, fastest 6.5 s, slowest 21.2 s, with up to 6 started at once. The photo upload (about 0.6 s) and the download (about 0.5 s) come on top.
- **AI label:** Clothsy's own label was inside 18 of 18 files.
- **Garment kept its shape and details:** 15 of 18, judged by eye by an AI assistant, not a formal test. The 3 misses: the wrap-front dress on the man, twice, and the white shirt once, which came back knee-long on the full-length photo. On the woman the wrap-front dress counts as kept, but its front crossing is softer.
- **Colour:** small shifts on several pictures (the henley a little bluer, the overshirt a little lighter, the wrap-front dress paler).
- **What we changed:** the wrap-front dress is not offered in live mode.

![Three real Clothsy AI try-ons of one gift, next to the garment photos](docs/live-try-ons.jpg)

*Real Clothsy AI results from one gift, 1 January 2027, on a local server with a real key. The person is AI-generated. The seconds are the measured ones.*

This is a small sample, from one day, with AI-made people only. It says nothing about fit, size or accuracy in general.

**Giftfit is a gifting app written for the Clothsy AI virtual try-on API** (HackTheFashion Global'26, track: Try-On Commerce). The giver shortlists up to three pieces and sends a link. The recipient says yes on their own phone (18+), takes one selfie, and sees every piece in a picture of themselves. They tap a favourite, and the giver sees the try-ons and the pick before paying. The giver gets an answer from the person who will wear it. The giver sees the finished try-on pictures, never the selfie file.

**Why:** ask your brother what he wants for his birthday and he says, "Anything's fine." Send him a photo of a shirt and he says, "Nice." He has never seen himself in it. Giftfit lets him look before you buy. In a survey of 1,000 US adults on 15 January 2026, 22% had already returned unwanted holiday gifts, and clothing and accessories were among the most commonly returned items ([CouponFollow, January 2026](https://couponfollow.com/research/holiday-gift-return-trends)). I have not measured whether Giftfit lowers that number. It costs some of the surprise, and it does not check size: the giver still has to.

![Giver shortlists three pieces](docs/giver.png)

## What happens between the two phones

One gift is one row in `gifts` with a version number, plus one row per shortlisted piece in `fittings`. Every state change on either table is a compare-and-set, so two taps, two tabs or two devices can never start a second paid try-on. A fitting can only change while its gift is still fitting, and closing a gift (erase, expiry, decline) rejects open fittings and wipes results in one transaction, so a late result cannot reappear. Before every `POST /tryons`, retries included, the server checks again that the gift is still open, so a closed gift never starts another try-on:

```ts
// lib/gifts.ts: cas() (gifts), fcas() (fittings), closeGift() (one transaction)
UPDATE gifts    SET state=?, version=version+1, ... WHERE id=? AND version=? AND state=?
UPDATE fittings SET state=?, version=version+1, ... WHERE id=? AND version=? AND state=?
                AND EXISTS(SELECT 1 FROM gifts WHERE id=fittings.gift_id AND state='fitting')
```

```mermaid
sequenceDiagram
    participant G as Giver phone
    participant S as Giftfit server
    participant R as Recipient phone
    participant C as Clothsy AI API
    G->>S: POST /api/gifts (1-3 garmentIds)
    S-->>G: giver link + recipient link (two secret tokens)
    G-->>R: sends the recipient link (any chat app)
    R->>S: GET gift (sees the shortlist + retention lines)
    R->>S: POST consent {consent:true, adult:true}
    Note over S: CAS created -> consented, consent_at stored server-side
    R->>S: POST fit (one selfie)
    Note over S: CAS consented -> fitting, attempt+1, one fittings row per piece
    S->>C: POST /images (selfie, once)
    par one call per shortlisted piece
        S->>C: POST /tryons consent:true, Idempotency-Key gf-gift-a1-g0
        S->>C: POST /tryons consent:true, Idempotency-Key gf-gift-a1-g1
        S->>C: POST /tryons consent:true, Idempotency-Key gf-gift-a1-g2
    end
    alt 429 RATE_LIMITED
        S->>C: same request, SAME Idempotency-Key, after Retry-After
    else 422 PERSON_PHOTO_REJECTED
        S-->>R: retake prompt with the API reason (no credit used)
        R->>S: new selfie, attempt 2, new keys
    else GARMENT_REJECTED on one piece
        Note over S: that fitting is rejected, the other pieces carry on
    end
    loop every status read (G or R), at most one Clothsy poll per 2.5 s per piece
        S->>C: GET /tryons/id
    end
    S->>C: GET resultUrl (logged as /result-download, never the secret link; a 404 ends that piece as needs_review)
    Note over S: live: file kept byte for byte. Sample mode: caption burned in, XMP label added. CAS fitting -> done
    Note over S: all pieces settled: gift -> done, selfie id dropped, 24 h expiry starts
    S-->>R: try-ons with "This one" / "None of these"
    S-->>G: try-ons only (never the selfie file)
    R->>S: POST pick
    S-->>G: "Arjun's pick" badge, Wrap it
```

In mock mode the "Clothsy AI API" column is a stand-in inside our own server, so the selfie is held in our database while the gift is fitting. A database trigger deletes it in the same transaction that moves the gift out of `fitting`, whichever route caused it (`lib/db.ts`).

![Recipient wait strip: three pieces fitting side by side](docs/recipient-wait.png)

The pick on both phones, live mode, the same real gift:

![Live mode: the pick on the recipient's phone and on the giver's phone](docs/live-pick-both-phones.jpg)

The same step in sample mode:

![Sample mode: the pick on both phones, each picture labelled as a sample](docs/result-both-phones.png)

A gift costs **1 to 3 Clothsy try-ons** (one per shortlisted piece). Rejected photos and rejected garments cost nothing, and a retry on the same Idempotency-Key is charged once.

## Request log of a real gift (live mode, real Clothsy AI)

One whole gift on a local server with a real key, 1 January 2027 (times in UTC). The person is AI-generated. One selfie and three garments go up once, then three try-ons start, each with its own key and `consent: true`. All three pictures were on the phone 14.6 s after the photo was chosen, and the gift used 3 credits. These are all 17 calls, the credit check first; job ids are shortened ([screenshot](docs/request-log-live.png)).

```
12:24:43.293  GET /account            -                                              try 1  200  -         418 ms
12:24:47.220  POST /images            -                                              try 1  201  -         738 ms
12:24:47.961  POST /images            -                                              try 1  201  -         248 ms
12:24:47.962  POST /images            -                                              try 1  201  -         421 ms
12:24:47.962  POST /images            -                                              try 1  201  -         522 ms
12:24:48.425  POST /tryons            gf-43353f04-7c5e-406e-94db-8b2aec214675-a1-g1  try 1  202  -        1300 ms  consent=true
12:24:48.264  POST /tryons            gf-43353f04-7c5e-406e-94db-8b2aec214675-a1-g0  try 1  202  -        1481 ms  consent=true
12:24:48.491  POST /tryons            gf-43353f04-7c5e-406e-94db-8b2aec214675-a1-g2  try 1  202  -        1431 ms  consent=true
12:24:53.610  GET /tryons/36eeeaa5... -                                              try 1  200  pending   176 ms
12:24:53.611  GET /tryons/102a1cf6... -                                              try 1  200  pending   177 ms
12:24:53.611  GET /tryons/3d238d1c... -                                              try 1  200  success   263 ms
12:24:53.877  GET /result-download    -                                              try 1  200  -         141 ms
12:24:56.401  GET /tryons/102a1cf6... -                                              try 1  200  pending   151 ms
12:24:56.401  GET /tryons/36eeeaa5... -                                              try 1  200  success   212 ms
12:24:56.615  GET /result-download    -                                              try 1  200  -         137 ms
12:24:59.256  GET /tryons/102a1cf6... -                                              try 1  200  success   221 ms
12:24:59.478  GET /result-download    -                                              try 1  200  -         136 ms
```

## Request log of a test run (mock mode: no call reached Clothsy AI)

Each gift has its own log page at `/log?token=<gift token>` ([screenshot](docs/request-log.png)). The excerpts below are pasted from that log for three test gifts in the browser suite, with `CLOTHSY_MODE=mock` and `MOCK_LATENCY_MS=5000` (times in UTC). The log stores no image ids, no photos and no result links (the download is logged as `/result-download`).

T1: three pieces. The four `POST /images` are the selfie, once, and the three garment pictures. Then three parallel try-ons, each with `consent: true` and its own key. The stand-in finishes them one at a time, 4.5 s apart:

```
15:52:29.804  POST /images               -                                              try 1  201  -                      consent=-
15:52:29.812  POST /images               -                                              try 1  201  -                      consent=-
15:52:29.818  POST /tryons               gf-5655031a-88be-4b62-9d9c-54643b73ea05-a1-g0  try 1  202  -                      consent=true  title="White linen kurta shirt with band collar, long sleeve"
15:52:29.829  POST /images               -                                              try 1  201  -                      consent=-
15:52:29.840  POST /tryons               gf-5655031a-88be-4b62-9d9c-54643b73ea05-a1-g1  try 1  202  -                      consent=true  title="Tan overshirt with chest pockets"
15:52:29.846  POST /images               -                                              try 1  201  -                      consent=-
15:52:29.851  POST /tryons               gf-5655031a-88be-4b62-9d9c-54643b73ea05-a1-g2  try 1  202  -                      consent=true  title="Grey slub linen short-sleeve notch-neck tunic top"
15:52:33.231  GET  /tryons/{id}          -                                              try 1  200  pending                consent=-
15:52:33.232  GET  /tryons/{id}          -                                              try 1  200  pending                consent=-
15:52:33.232  GET  /tryons/{id}          -                                              try 1  200  pending                consent=-
15:52:37.254  GET  /tryons/{id}          -                                              try 1  200  pending                consent=-
15:52:37.254  GET  /tryons/{id}          -                                              try 1  200  pending                consent=-
15:52:37.254  GET  /tryons/{id}          -                                              try 1  200  success                consent=-
15:52:37.259  GET  /result-download      -                                              try 1  200  -                      consent=-
15:52:39.762  GET  /tryons/{id}          -                                              try 1  200  pending                consent=-
15:52:39.762  GET  /tryons/{id}          -                                              try 1  200  success                consent=-
15:52:39.768  GET  /result-download      -                                              try 1  200  -                      consent=-
15:52:43.670  GET  /tryons/{id}          -                                              try 1  200  pending                consent=-
15:52:46.218  GET  /tryons/{id}          -                                              try 1  200  success                consent=-
15:52:46.223  GET  /result-download      -                                              try 1  200  -                      consent=-
```

T2c: `RATE_LIMITED` twice, then accepted. All three tries use the **same** Idempotency-Key, so the piece is charged once:

```
15:53:17.367  POST /images               -                                              try 1  201  -                      consent=-
15:53:17.372  POST /tryons               gf-86d64614-d1b3-423d-8951-50426852f974-a1-g0  try 1  429  RATE_LIMITED           consent=true  title="Pale blue printed kurti tunic with paisley and fern border" retry-after=1s
15:53:18.379  POST /tryons               gf-86d64614-d1b3-423d-8951-50426852f974-a1-g0  try 2  429  RATE_LIMITED           consent=true  title="Pale blue printed kurti tunic with paisley and fern border" retry-after=1s
15:53:19.386  POST /tryons               gf-86d64614-d1b3-423d-8951-50426852f974-a1-g0  try 3  202  -                      consent=true  title="Pale blue printed kurti tunic with paisley and fern border"
15:53:22.412  GET  /tryons/{id}          -                                              try 1  200  pending                consent=-
15:53:25.428  GET  /tryons/{id}          -                                              try 1  200  success                consent=-
15:53:25.430  GET  /result-download      -                                              try 1  200  -                      consent=-
```

T2b: `PERSON_PHOTO_REJECTED`. The recipient sees the API's reason and retakes the photo; attempt 2 gets a new key (`-a2-`):

```
15:53:08.572  POST /images               -                                              try 1  201  -                      consent=-
15:53:08.577  POST /images               -                                              try 1  201  -                      consent=-
15:53:08.583  POST /tryons               gf-108de45e-827d-4613-9dad-9b25c49bc908-a1-g0  try 1  422  PERSON_PHOTO_REJECTED  consent=true  title="Pale blue printed kurti tunic with paisley and fern border"
15:53:08.974  POST /images               -                                              try 1  201  -                      consent=-
15:53:08.979  POST /tryons               gf-108de45e-827d-4613-9dad-9b25c49bc908-a2-g0  try 1  202  -                      consent=true  title="Pale blue printed kurti tunic with paisley and fern border"
15:53:12.904  GET  /tryons/{id}          -                                              try 1  200  pending                consent=-
15:53:16.921  GET  /tryons/{id}          -                                              try 1  200  success                consent=-
15:53:16.925  GET  /result-download      -                                              try 1  200  -                      consent=-
```

## Tests

Start the production build in mock mode with the test hooks on, then run the browser suite (Playwright, two browser contexts = two phones):

    rm -rf data && npm run build
    CLOTHSY_MODE=mock GIFTFIT_TEST_HOOKS=1 MOCK_LATENCY_MS=5000 LOG_ADMIN_TOKEN=<16+ chars> npx next start -p 3000
    URL=http://127.0.0.1:3000 ADMIN=<same token> node tests/e2e.cjs     # CDP_URL=http://127.0.0.1:<port> attaches to a running Chrome

| Test | What it proves | Result (2027-01-01) |
|---|---|---|
| T1 | Giver shortlists 3 (a 4th is disabled). Recipient consents and sends one selfie. 3 POST /tryons, each `consent:true`, own key, 202. 3 results with caption and alt text on both screens. Recipient's pick shows on the giver screen. Result JPEG carries the XMP label for a sample picture, makes no AI claim, and is served as `giftfit-sample-picture.jpg`. | PASS, 3 results |
| T2a | Two devices tap consent within 1 s and both upload: still exactly 3 POST /tryons and 3 charges for 3 pieces | PASS |
| T2b | PERSON_PHOTO_REJECTED: retake prompt with the API reason, then a new key and 1 charge | PASS |
| T2c | 429, 429, 202 on the same key: 1 charge, 1 credit spent | PASS |
| T2d | After 24 h: "This fitting has expired", every result URL returns 410 with no image bytes | PASS |
| T2e | Partial failure: 3 pieces, one GARMENT_REJECTED. Gift done with 2 try-ons and 2 charges. Recipient is told which piece failed; the giver gets a generic note. | PASS |
| T2f | Result download returns 404: that piece ends rejected with needs_review, the gift asks for a retake, and nothing is left stuck | PASS |
| T2g | The gift expires while a result download is still running (mock answers 4 s late): the late result writes nothing, the fitting is closed, and no bytes or alt text survive. The result URL returns 410. | PASS |
| T3 | Fit without consent gives 403 with zero Clothsy calls. Unticked 18+ is refused. The giver's JSON and URLs never expose the selfie or its id. | PASS |
| T8 | Built with a sentinel key: 0 hits for the variable name or the value in `.next/static`, no `NEXT_PUBLIC_` anywhere | PASS (`CLOTHSY_API_KEY=clothsy_live_SENTINEL npx next build && grep -rl "CLOTHSY_API_KEY\|SENTINEL" .next/static` prints nothing) |
| T9 | `/api/log` gives 404 for anonymous users, a wrong admin token or an unknown gift token. A gift token returns only that gift's rows. `x-admin-token` returns all gifts. No `img_`, no result URL and no gift token in any log response, and no result URL in any gift response. `/log` stays private without a token. | PASS |
| T11 | The selfie is gone from the database after every ending: done (all 3 results still delivered), photo rejected, declined, erased, expired, every piece failed, abandoned past the limit (with and without other visits), erased during a slow download. The test counts rows and also searches the raw database files for marker bytes put in the photo. A photo sent to a closed gift is refused and not stored. | PASS |
| T12 | A second server in live mode with a sentinel key and an old database: leftover photos from the first version are purged at start, the consent text, footer, page description and log text are the live wording (and the sample wording on the mock server, from the same build), and the key is not in anything sent to the page. A saved picture's file name follows the mode that made it. Before consent the live page states Clothsy's 90 days and AI training; the declined, erased and expired screens repeat it, say whom to ask for earlier deletion, and fit a 390 px phone. The giver's erased, expired and finished pages do not claim that every copy is gone. Home, the giver page and the yes page keep the live words. The service here is a fake on the same machine. | PASS |
| T13 | Mock pictures of all 6 garments, read back pixel by pixel: the garment is an opaque, unwarped cut-out with an even white edge below the chin, nothing outside the sticker and its shadow has changed, and the caption is readable. A garment without a cut-out becomes a photo card. When no face is found (drawn people tilted 45 and 90 degrees, upside down, at the bottom edge, in a 500x4000 photo), the whole photo is shown smaller with every pixel unchanged, and the sticker sits fully outside it. | PASS |
| T14 | On a phone, each new step's heading comes into view and takes the focus, with no smooth scrolling under reduced motion. The mock screens show no seconds, speed, credit or AI claim. Each step starts at its heading, not at the page footer, and stops on a clean edge. The mock wait strip shows only states that have happened, each on one line. Deleted results are called deleted, not expired. The mock picture keeps the whole head of tall, wide, off-centre and rotated photos, not stretched. `/demo` is Maya's gift of the white shirt, tan overshirt and grey linen henley to Arjun. | PASS |
| T15 | A stored gift whose garment has left the catalogue: both pages open with a plain message, and nothing can be fitted, shown or picked. Erase and decline still return success and delete the selfie and the pictures, while fitting and when finished. Expiry and the 9 minute limit do too. Opening the link mid-fitting stops the fitting and deletes the selfie. | PASS |
| T16 | A live-mode server against a fake Clothsy on the same machine. The recipient declines, then in a second run erases, during a slow selfie upload, a slow garment upload, the wait before a try-on is retried, the wait before the selfie is sent again, and a slow garment upload after a restart. After the close: 0 POST /tryons, the selfie is not sent again, and nothing is stored. A gift left open still gets its 3 try-ons after the same faults. | PASS |
| T17 | Keyboard only: Tab reaches both photo buttons with a visible outline, Enter opens the file picker, and the photo chosen that way is fitted. | PASS |
| T18 | Sample mode is said out loud: home, `/demo` with "Use my own photo instead" and a full gift never credit Clothsy AI with a picture, the sample notice is on the first screen of a phone, and all three result pictures on both phones say they are samples. No page and no server answer says the clothes were tried on or shown on the person (18 places, a retake and a missing picture included). | PASS |
| T19 | "Wrap it" (mouse or keyboard) shows "Wrapped", a status region says so and that nothing was bought, the state stays while the page updates, and a new pick starts unwrapped. | PASS |
| T20 | Broken JSON, `null` or an empty body to the POST routes gives 400 with a short message, and the gift is untouched. | PASS |

100/100 checks pass, plus T8 and `tsc --noEmit`.

### Live mode tests

T21 to T29, R1 to R11, D1 to D3, H1, H2 and Q1 to Q6 run the live mode against `tests/fake-clothsy.cjs`, a fake Clothsy on the same machine. They need no key and never call the real service. Each test starts its own server, database and ports, and at most 4 run at a time:

    npm run build && node tests/live.cjs        # or only some: node tests/live.cjs T21 R4

| Test | What it proves | Result (2027-01-01) |
|---|---|---|
| T21 | A live gift gives 3 pictures on both phones, each with the AI caption and alt text. All 6 served files have the same sha256 as the files the service sent, with the AI label inside. PNG and WebP results keep their bytes and get the right type and file ending. A file that is no picture is not shown or stored. | PASS |
| T22 | No credits, a refused key, or a 502 or 503 on every start: new gifts are sample gifts, both phones and the home page say why, and nothing more is sent to the service. | PASS |
| T23 | A yes counts only for the text that was read. If live goes off while the consent page is open, the old yes gets 409, the page shows the new text, and no photo can be sent until there is a new yes. The same holds the other way round. | PASS |
| T24 | The service fails after the selfie was sent: the page says so and never changes to samples by itself. "Try again" and "See sample pictures instead" both ask for a new selfie, and the first one is not used. | PASS |
| T25 | The limits per day and per visitor hold when two gifts of 3 start at the same moment. The visitor is stored only as a keyed hash, which is gone after 24 hours. | PASS |
| T26 | 15 pieces at once: never more than 12 calls in any 60 seconds, the rest say they are waiting their turn, and all 15 finish, each started once. | PASS |
| T27 | A database made by an older version opens. Its finished gift still shows its samples, and its open gift asks for consent again and can be played. | PASS |
| T28 | A slow try-on: the page says it takes longer than usual at 35 s, not before 30 s. At 65 s it still checks, and the bar is not full. | PASS |
| T29 | One of three try-ons fails: two are shown, the third is named, and nobody is told that no credit was used. | PASS |
| R1 | The database is lost twice in one day: the day's 10 try-ons are still the limit. A missing budget setting gives one clear warning in the log. | PASS |
| R2 | The credits held back stay untouched until 22 January. From then on 10 a day are given out, also after a restart with an empty database. | PASS |
| R3 | Credits cannot be read: nothing is started, and the gift says why. | PASS |
| R3b | Clothsy's credit answer fails quickly once or twice: it is asked again, and the gift stays live. After a longer failure, new gifts are live again within seconds of its end. If Clothsy does not answer at all, no page waits longer than 6 seconds. | PASS |
| R4 | Two gifts at the same moment near the reserve: not one start goes below it. Running try-ons count as used before they are charged. | PASS |
| R5 | 2 try-ons left and a shortlist of 3: all three are samples. A shortlist of 2 is still live. | PASS |
| R6 | The wrap-front dress is not offered in live mode, and a direct request for it is refused. Sample mode still has it. | PASS |
| R7 | The server is killed while three try-ons are being started, or their answers are lost. The page does not say that no credit was used, and the day's places stay taken. | PASS |
| R8 | The server is killed during the photo upload: after 3 minutes the page asks for the photo again, and the second photo gives three pictures. Live and sample mode. | PASS |
| R9 | The disk is lost with three try-ons still running and 104 credits: no new start, so the held-back 100 stay untouched. 15 minutes later the normal line applies again. | PASS |
| R10 | The disk is lost while 9 try-ons run on a day limit of 10: the next selfie is not sent on and nothing starts for two minutes. Then the credits are read anew and exactly one more try-on is given out. Five lost disks in a row start nothing. On the phone, the page says that the photo waits, then sends it by itself; a "no thanks" during the wait sends nothing. | PASS |
| R11 | A visitor who has used up their own limit opens somebody else's gift link: the gift does not change. Their limit counts only at their own yes and start. | PASS |
| D1 to D3 | `/demo` played tap by tap with "Use my own photo instead", in a real browser, on both phones: live, with no credits, and with the day's try-ons used up. | PASS |
| H1 | The home page shows one recorded try-on, the unchanged file, with its date and the words that Arjun is an AI-generated person, at 390, 768 and 1440 px. It starts no try-on. In sample mode it is not there. | PASS |
| H2 | The page is drawn 3 s before its code arrives, as on a slow line or a host that has just woken up. Taps, names and garments entered in that gap are kept and run once: the demo starts by itself, one right gift is made, and a garment tapped twice stays out. | PASS |
| Q1 | The recorded gift on `/demo`, from Start to the pick, at 390 and 1280 px: each piece is ready after its own measured time, the recorded caption is on both phones, all six pictures are byte for byte the shipped files, no screen says live or sample, the pick reaches Maya, and the log says its rows are a replay. When Arjun deletes his results, the button to Maya's phone goes too. | PASS |
| Q2 | A recorded gift, its pages and its delete make no call to Clothsy AI, in live mode, with the day's limit at 0, and in sample mode. The day count and the credits do not change. A page name forged by a visitor does not change the home page footer. | PASS |
| Q3 | A recorded gift refuses a photo in any form. A request for one with other garments or names is refused. A normal or failed live gift never becomes one. | PASS |
| Q4 | "Use my own photo instead" gives live try-ons in live mode and labelled samples in sample mode, with no word about a recording. | PASS |
| Q5 | A recorded gift can be declined, deleted and expires. A reload, a second tab and a server restart in the middle of the wait lose nothing. | PASS |
| Q6 | The whole recorded demo works with the keyboard alone, and nothing moves under reduced motion. | PASS |

230/230 checks pass. R7 to R11 came from two independent reviews that broke earlier versions; on those versions they fail. To see that the tests notice a fault, we broke three rules on purpose, each in its own copy: the unchanged result file, the reserve, and the check of which consent text was read. T21, then R1, R2, R4 and R5, then T23 failed, as they should. For the recorded demo we put seven faults into one copy: Q1, Q2, Q3, Q5 and Q6 failed.

## Limits

- **Mock vs live, honestly:** every try-on in the tests above ran against `lib/mock-clothsy.ts` (T16: a small fake server inside the test; the live-mode checks use `tests/fake-clothsy.cjs`, a fake Clothsy on the same machine), an in-process stand-in that follows Clothsy's published HTTP shape (status codes, error codes, Retry-After, idempotent replay, credits). Its picture is a paper-doll collage: a flat cut-out of the garment laid on the photo below the chin, or beside the whole photo when the face finder finds no face (a tilted head, for example), captioned "Sample picture, not a real try-on". The real `clothsy-ai` SDK runs in both modes, so the retries and headers are the vendor's own code. Live mode is an env switch (see "Switch to the real Clothsy API" below).
- **The selfie in live mode:** it goes straight to Clothsy AI, and Giftfit does not store it. Giftfit keeps only the image id, until the try-ons finish. Clothsy keeps "the person photo, the product image and the result of each API try-on for 90 days", then deletes them, and "from 22 December 2026" it also uses them "to train and improve our AI" ([terms, section 5](https://clothsyai.fabricvton.com/tos), read 2027-01-01). The 90 days also cover a try-on that fails or is refused. An upload that no try-on uses is deleted within 2 days. The recipient reads this before consent, and the closed screens repeat it with a contact for earlier deletion. If the recipient declines or erases, Giftfit drops the image id, does not send the selfie again and starts no further try-on. An upload already on its way can still arrive at Clothsy. The API docs and SDK we checked have no call to delete an upload, so that copy stays there, unused by Giftfit, until Clothsy's own deletion. Try-ons started before the close cannot be cancelled; Giftfit does not fetch or keep their results, but Clothsy keeps its copies as above.
- **The selfie in mock mode (sample gifts):** it is not sent to Clothsy AI. Our stand-in holds it in our own database while the gift is fitting. It is deleted when the pictures are finished, or when the photo is rejected, the gift is declined, erased or expired, or every piece fails. Declining and erasing work at every step, also when a garment has left the catalogue. An abandoned fitting is stopped after 9 minutes, checked on every gift request, every 30 seconds and at server start, so the photo is gone within 10 minutes while the server runs. A local database file uses `secure_delete` and no WAL, so deleted photo bytes do not stay in the file. With a remote `DATABASE_URL` the provider decides how long deleted pages and backups last. The mock results show the photo with a garment on it or beside it.
- **Results:** Giftfit keeps them for 24 hours in both modes, then deletes them. The recipient can delete Giftfit's copy sooner. The recipient sees the lines for the current mode before saying yes.
- **Consent:** adults only, opt-in. Consent and the 18+ statement are recorded server-side with a timestamp before any Clothsy call, and every POST /tryons sends `consent: true`. Nothing is pre-ticked, "No thanks" is one tap, and there is no fake urgency.
- **Only the recipient's own photo.** The giver cannot upload anyone's picture, so there are no celebrity or third-party photos and no minors (the recipient attests 18+; the demo set is adults only).
- **Daywear and outerwear only.** No undergarments and no swimwear.
- **Every result says what it is:** in live mode Giftfit stores and serves the file exactly as Clothsy sends it, byte for byte, so Clothsy's own AI label inside the file stays intact. The words "AI try-on - fit, colour and drape may differ" are on the page under the picture, and the picture has alt text. In mock mode no AI makes the picture, so the caption "Sample picture, not a real try-on" is burned into it and the XMP label is `compositeCapture`. Giftfit never claims an exact fit.
- **Wording follows the mode:** every text that is true in only one mode (headline, photo handling, footer, wait steps, speed, credits, captions) is in `lib/mode-copy.ts`, and each gift page uses the mode of its own gift. Speed and seconds are shown in live mode only; the "under 30 seconds" line is quoted from the [Clothsy docs](https://clothsyai.fabricvton.com/docs/api).
- **Live try-ons are limited, on purpose.** Each finished try-on costs one Clothsy credit, and the credits are few. So there is a limit per day and per visitor, and a number of credits is held back until a set date, so that the try-ons last. A gift starts live only when there is enough for all its pieces; with 2 left, a gift of 3 is a sample gift. If Giftfit cannot read how many credits are left, it starts nothing. Giftfit also starts at most 12 try-ons a minute, and further pieces show "waiting its turn".
- **If Clothsy AI stops after a selfie was sent,** the page says so and offers "Try again" or "See sample pictures instead". Both ask for a new selfie, because Giftfit did not keep the first one. It never changes to sample pictures by itself.
- **The burgundy wrap-front dress is offered in sample mode only.** In a live test the picture came back with the wrong garment shape, so it is switched off for live gifts (`live: false` in `lib/garments.ts`).
- **No biometric inference:** no body measurements, no emotion or attribute guesses, and no clinical or adaptive-garment claims.
- **The key stays on the server:** every SDK module imports `server-only`, and T8 proves the key is not in the client bundle.
- **Garment images** are 6 real Pexels-licence photos (credits in ASSETS.md and the footer).
- **No shop behind it.** "Wrap it" only shows "Wrapped": there is no store behind it, and nothing is bought.

## Run locally (mock adapter, no key needed)

    npm install
    cp .env.example .env.local      # CLOTHSY_MODE=mock
    npm run build && npm start      # /demo plays both phones on one screen
    # after pulling a schema change: rm -rf data

Request log: open it from a gift page ("Request log for this gift"). The all-gifts view needs `LOG_ADMIN_TOKEN` (16+ chars) in the server env, typed into the /log admin box (sent as the `x-admin-token` header). If the variable is unset, the all-gifts view is off.

## Switch to the real Clothsy API

    CLOTHSY_MODE=live
    CLOTHSY_API_KEY=clothsy_live_...   # server only; never NEXT_PUBLIC_

These settings protect the credits. All are optional:

| Setting | Without it | What it does |
|---|---|---|
| `LIVE_DAILY_TRYONS` | 10 | Most live try-ons in one day (UTC) |
| `LIVE_PER_VISITOR_TRYONS` | 12 | Most live try-ons for one visitor in 24 hours. It only matters when the day's limit is higher |
| `LIVE_VISITOR_HEADER` | `cf-connecting-ip` on Render, else none | The header your own proxy sets with the visitor's address. Without one, all visitors count as one. Only a salted hash is stored, for 24 hours |
| `LIVE_CREDIT_FLOOR` | 0 | Never go below this many credits |
| `LIVE_RESERVE` | 100 | Credits held back until `LIVE_RESERVE_UNTIL` |
| `LIVE_RESERVE_UNTIL` | `2027-01-22T00:00:00Z` | When the held-back credits are released |
| `LIVE_BUDGET_FROM`, `LIVE_BUDGET_CREDITS` | not set | First day (`YYYY-MM-DD`) and the credits on that day. With both, the day's limit is also checked against Clothsy's own credit count, so a lost database does not reset it. Try-ons still running when the database is lost are not in that count yet. So a new database starts no live try-on for its first two minutes (the slowest of our real ones took 21.2 s), and then reads the credits anew. A photo sent in that time waits on the phone and goes by itself. And while credits are held back, a database under 15 minutes old starts a gift only with one day's limit to spare above the held-back credits. Without them the server writes a warning at start |

Deploying to Vercel needs `DATABASE_URL=libsql://<db>.turso.io` and `DATABASE_AUTH_TOKEN` (Turso free tier): same SQL, same compare-and-set. A serverless host does not keep the 30 second timer running, so there the limit is checked on requests only.

Pitfalls: PITFALLS.md. Assets and licences: ASSETS.md. Build notes: BUILD-REPORT.md.
