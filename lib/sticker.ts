import "server-only";
import sharp from "sharp";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { findFace } from "./find-face";
import { GARMENTS } from "./garments";

// The stand-in's picture: a paper-doll collage. The garment is a flat, opaque sticker with a
// white cut line and a small shadow, laid on the photo below the chin. It is never bent to the
// body, so nobody can take it for a real try-on. The photo is only scaled or cropped at the
// feet; no pixel of the person outside the sticker and its shadow is changed.

export const W = 768;
export const H = 1024;
const FLOOR = H - 96; // the burned-in caption (caption.ts) covers what is below
const EDGE = 9; // white cut line, the same width all round
const GAP = 8; // chin to sticker
const SHOULDERS = 2.7; // shoulder width in face widths
const PAGE = "#FAF6F1"; // BRAND.lock light.bg
const MIN_PHOTO = 0.62; // a close-up is made smaller to make room below the chin, but not below this

/** public/cutouts/<id>.webp. span: shoulder width as a share of the cut-out; neck: where the collar is across it. */
const CUTOUT: Record<string, { span: number; neck: number }> = {
  "white-mandarin-shirt": { span: 0.58, neck: 0.475 },
  "grey-linen-henley": { span: 0.62, neck: 0.5 },
  "printed-tunic": { span: 0.78, neck: 0.55 },
  "burgundy-wrap-top": { span: 0.76, neck: 0.5 },
  "grey-overshirt": { span: 0.7, neck: 0.42 },
  "leather-jacket": { span: 0.8, neck: 0.5 },
};

type Piece = { image: Buffer; span: number; neck: number };

/** The garment's cut-out, or its product photo as a card when there is no cut-out. */
async function piece(title: string, photo: Buffer): Promise<Piece> {
  const id = GARMENTS.find((g) => g.title === title)?.id;
  if (id && CUTOUT[id]) {
    const image = await readFile(path.join(process.cwd(), "public/cutouts", `${id}.webp`)).catch(() => null);
    if (image) return { image, ...CUTOUT[id] };
  }
  return { image: await sharp(photo).autoOrient().png().toBuffer(), span: 1, neck: 0.5 };
}

/** Garment at width w with its white edge and shadow; `pad` is the room added on each side. */
async function sticker(image: Buffer, w: number) {
  const pad = EDGE + 14;
  const cut = await sharp(image).resize({ width: w }).ensureAlpha()
    .extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png().toBuffer({ resolveWithObject: true });
  const { width, height } = cut.info;
  const alpha = await sharp(cut.data).extractChannel(3).raw().toBuffer();
  // Grow the outline by EDGE pixels in every direction: stamp a disc on each outline pixel.
  const grown = Buffer.from(alpha.map((a) => (a > 127 ? 255 : 0)));
  const solid = Buffer.from(grown);
  for (let y = pad; y < height - pad; y++) {
    for (let x = pad; x < width - pad; x++) {
      const i = y * width + x;
      if (!solid[i] || (solid[i - 1] && solid[i + 1] && solid[i - width] && solid[i + width])) continue;
      for (let dy = -EDGE; dy <= EDGE; dy++) {
        const r = Math.floor(Math.sqrt(EDGE * EDGE - dy * dy));
        grown.fill(255, i + dy * width - r, i + dy * width + r + 1);
      }
    }
  }
  const raw = { raw: { width, height, channels: 1 as const } };
  const soft = await sharp(grown, raw).blur(3).extractChannel(0).raw().toBuffer();
  const outline = Buffer.from(soft.map((v) => (v > 127 ? 255 : 0))); // rounds off small jags
  const layer = async (color: string, blur: number, strength: number) => {
    const mask = await sharp(outline, raw).blur(blur).linear(strength, 0).extractChannel(0).raw().toBuffer();
    return sharp({ create: { width, height, channels: 3, background: color } }).joinChannel(mask, raw).png().toBuffer();
  };
  return { cut: cut.data, edge: await layer("#FFFFFF", 1, 1), shadow: await layer("#16120F", 5, 0.38), pad };
}

export async function paperDoll(personPhoto: Buffer, garmentPhoto: Buffer, title: string): Promise<Buffer> {
  // The photo keeps its shape and its top edge, so the whole head stays in frame. What is taller
  // than the picture is cropped at the feet end; what is missing below is page colour.
  const photoAt = async (w: number) => {
    const full = await sharp(personPhoto).autoOrient().resize({ width: w }).png().toBuffer({ resolveWithObject: true });
    return sharp(full.data).extract({ left: 0, top: 0, width: w, height: Math.min(H, full.info.height) }).png().toBuffer();
  };
  let person = await photoAt(W);

  const { image, span, neck } = await piece(title, garmentPhoto);
  const meta = await sharp(image).metadata();
  const ratio = meta.height / meta.width;
  const face = await findFace(person);
  // No face found (a drawing, a turned head): a fixed place on the chest of a centred person.
  let x = face?.x ?? W / 2;
  let top = face ? face.y + face.size * 0.58 + GAP + EDGE : H * 0.36;
  let w = Math.min(face ? (face.size * SHOULDERS) / span : 400 / span, W * 0.92);

  // A close-up leaves no room below the chin. Make the photo smaller; never cover the face.
  const k = face ? Math.min(1, Math.max(MIN_PHOTO, FLOOR / (top + w * ratio + EDGE))) : 1;
  const pw = Math.round(W * k);
  if (k < 1) {
    person = await photoAt(pw);
    x = (W - pw) / 2 + x * k;
    top *= k;
    w *= k;
  }
  w = Math.round(Math.min(w, (FLOOR - EDGE - top) / ratio)); // still too long: a smaller sticker
  if (w < 40) throw new Error("no room for the garment below the face");
  const s = await sticker(image, w);
  const left = Math.round(Math.min(Math.max(x - w * neck, EDGE + 4), W - w - EDGE - 4)) - s.pad;
  const y = Math.round(top) - s.pad;
  return sharp({ create: { width: W, height: H, channels: 3, background: PAGE } })
    .composite([
      { input: person, left: Math.round((W - pw) / 2), top: 0 },
      { input: s.shadow, left: left + 2, top: y + 5 },
      { input: s.edge, left, top: y },
      { input: s.cut, left, top: y },
    ])
    .jpeg({ quality: 92 })
    .toBuffer();
}
