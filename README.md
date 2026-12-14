# Giftfit

Gift clothes they have already tried on. The giver picks a garment and sends a link; the recipient says yes (18+), takes one selfie, and both see an AI try-on (Clothsy AI) with a burned-in "may differ" caption. The giver never sees the selfie.

## Run locally (mock adapter, no key needed)

    npm install
    cp .env.example .env.local      # CLOTHSY_MODE=mock
    npm run build && npm start      # or: npm run dev
    open http://localhost:3000      # /demo plays both phones, /log shows every API call

## Switch to the real Clothsy API (one env var + the key)

    CLOTHSY_MODE=live
    CLOTHSY_API_KEY=clothsy_live_...   # server only; never NEXT_PUBLIC_

Note: live mode needs real garment photos for good results (see ASSETS.md).

## Deploy (Vercel Hobby) - not done yet

Vercel's filesystem is read-only/ephemeral, so set DATABASE_URL=libsql://<db>.turso.io and DATABASE_AUTH_TOKEN (Turso free tier). Same SQL, same compare-and-set.

## Tests

    GIFTFIT_TEST_HOOKS=1 CLOTHSY_MODE=mock npm start -- -p 3000
    URL=http://127.0.0.1:3000 node tests/e2e.cjs     # CDP_URL=http://127.0.0.1:<port> to attach to an existing Chrome

T8 (key never in client code): build with a sentinel key, then `grep -rl "CLOTHSY_API_KEY\|<sentinel>" .next/static` must print nothing.

Pitfalls: PITFALLS.md. Assets and licences: ASSETS.md. Build notes: BUILD-REPORT.md.
