// Renders the 8 placeholder flat-lay garment images (own work, no third-party
// assets). Colours come only from BRAND.lock (chart + surface/ink tokens).
// Run: node scripts/make-garments.mjs
import sharp from "sharp";
import { mkdirSync } from "node:fs";

const BG = "#FAF6F1"; // light.bg
const INK = "#16120F"; // light.ink
const C = { bordeaux: "#4C041A", blush: "#FFCCBF", slate: "#5B6B7A", ochre: "#B8A26A", sage: "#7A9E8E", white: "#FFFFFF", ink: INK };

const W = 768, H = 1024;
const stroke = `stroke="${INK}" stroke-opacity="0.35" stroke-width="3" stroke-linejoin="round"`;

const shapes = {
  shirt: (f) => `
    <path d="M250 180 L330 150 Q384 190 438 150 L518 180 L640 300 L585 380 L530 330 L530 860 L238 860 L238 330 L183 380 L128 300 Z" fill="${f}" ${stroke}/>
    <path d="M330 150 L384 240 L438 150" fill="none" ${stroke}/>
    <line x1="384" y1="240" x2="384" y2="860" ${stroke}/>
    ${[300, 400, 500, 600, 700, 800].map((y) => `<circle cx="398" cy="${y}" r="7" fill="${BG}" ${stroke}/>`).join("")}`,
  tee: (f) => `
    <path d="M250 190 L330 160 Q384 215 438 160 L518 190 L630 290 L575 365 L525 325 L525 860 L243 860 L243 325 L193 365 L138 290 Z" fill="${f}" ${stroke}/>
    <path d="M330 160 Q384 215 438 160" fill="none" ${stroke}/>`,
  sweater: (f) => `
    <path d="M250 180 L330 150 Q384 205 438 150 L518 180 L600 330 L640 760 L575 775 L525 400 L525 850 L243 850 L243 400 L193 775 L128 760 L168 330 Z" fill="${f}" ${stroke}/>
    <path d="M330 150 Q384 205 438 150" fill="none" ${stroke}/>
    <rect x="243" y="815" width="282" height="35" fill="${f}" ${stroke}/>`,
  jacket: (f) => `
    <path d="M245 170 L330 145 L384 230 L438 145 L523 170 L610 330 L650 770 L585 785 L535 410 L535 840 L233 840 L233 410 L183 785 L118 770 L158 330 Z" fill="${f}" ${stroke}/>
    <line x1="384" y1="230" x2="384" y2="840" ${stroke}/>
    <rect x="265" y="520" width="90" height="100" fill="none" ${stroke}/><rect x="413" y="520" width="90" height="100" fill="none" ${stroke}/>
    <rect x="413" y="330" width="70" height="80" fill="none" ${stroke}/>`,
  coat: (f) => `
    <path d="M250 140 L330 115 L384 210 L438 115 L518 140 L600 300 L640 760 L580 775 L540 380 L560 950 L208 950 L228 380 L188 775 L128 760 L168 300 Z" fill="${f}" ${stroke}/>
    <path d="M330 115 L300 330 L384 420 L468 330 L438 115" fill="none" ${stroke}/>
    <rect x="228" y="560" width="312" height="34" fill="${f}" ${stroke}/>`,
  kurta: (f) => `
    <path d="M255 160 L340 140 L384 170 L428 140 L513 160 L600 300 L640 720 L580 735 L535 380 L555 940 L213 940 L233 380 L188 735 L128 720 L168 300 Z" fill="${f}" ${stroke}/>
    <line x1="384" y1="170" x2="384" y2="430" ${stroke}/>
    <line x1="233" y1="760" x2="225" y2="940" stroke="${BG}" stroke-width="5"/><line x1="535" y1="760" x2="543" y2="940" stroke="${BG}" stroke-width="5"/>`,
  dress: (f) => `
    <path d="M285 150 L345 135 L384 230 L423 135 L483 150 L560 260 L520 320 L490 300 L478 470 L600 930 L168 930 L290 470 L278 300 L248 320 L208 260 Z" fill="${f}" ${stroke}/>
    <path d="M345 135 L384 230 L460 480" fill="none" ${stroke}/>
    <line x1="290" y1="470" x2="478" y2="470" ${stroke}/>`,
};

const items = [
  ["linen-shirt", "shirt", C.sage],
  ["kurta", "kurta", C.bordeaux],
  ["chore-jacket", "jacket", C.slate],
  ["crew-sweater", "sweater", C.ochre],
  ["trench", "coat", C.blush],
  ["white-tee", "tee", C.white],
  ["wrap-dress", "dress", C.blush],
  ["overshirt", "shirt", C.ink],
];

mkdirSync("public/garments", { recursive: true });
for (const [id, kind, fill] of items) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <rect width="${W}" height="${H}" fill="${BG}"/>
    ${shapes[kind](fill)}
  </svg>`;
  await sharp(Buffer.from(svg)).png().toFile(`public/garments/${id}.png`);
  console.log("wrote", id);
}
