# ASSETS - Giftfit

| Asset | Path | Source | Licence | Notes |
|---|---|---|---|---|
| 8 garment flat-lays (linen shirt, kurta, chore jacket, crew sweater, trench, white tee, wrap dress, overshirt) | public/garments/*.png | Own work: drawn as SVG and rendered with sharp by scripts/make-garments.mjs (2026-12-14) | Repo licence (ours) | Adult daywear placeholders, BRAND.lock colours only. Flat silhouettes: fine for the mock, likely weak for a LIVE try-on (no fabric texture). Replace with licensed product photos (e.g. a partner retailer feed or CC0 photos with a recorded licence) before the demo video. |
| Logo mark | public/logo-mark.svg | /Users/thar/.workflow/scratch/marketing/brand/giftfit/logo/logo-mark.svg (chair-made, skill app-logo) | Ours | Header mark |
| App icon | app/icon.svg | .../giftfit/logo/logo-tile.svg | Ours | Favicon |
| Colour tokens | app/tokens.css | Verbatim copy of .../giftfit/generated/tokens.css (BRAND.lock v0) | Ours | brand-check PASS |
| Fonts: Instrument Serif, Geist, Geist Mono | next/font/google (self-hosted at build) | Google Fonts | SIL OFL 1.1 | |
| Test person fixture | generated at test time inside the browser (drawn shapes, not a person) | tests/e2e.cjs makeFixture() | n/a | Never written to the repo; screenshots land in test-results/ (gitignored) |

No photos of real people are in the repo.

Rejected sources: Met Museum open-access API (returned 410 Gone on 2026-12-14); Openverse search (results too noisy for clean adult daywear flat-lays with clear licences in the time box).
