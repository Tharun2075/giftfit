import "server-only";
import sharp from "sharp";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pico } from "./pico/pico.js";

// Where is the face? Used only by the stand-in, to lay a garment sticker below the chin.
// It finds a position, not a person: nothing is recognised, logged or stored.

export type Face = { x: number; y: number; size: number }; // centre and width, in pixels of the picture

type Detection = [row: number, col: number, size: number, score: number];
type Classify = (r: number, c: number, s: number, pixels: Uint8Array, ldim: number) => number;
type Pico = {
  unpack_cascade(b: Int8Array): Classify;
  run_cascade(i: { pixels: Uint8Array; nrows: number; ncols: number; ldim: number }, c: Classify, p: { shiftfactor: number; minsize: number; maxsize: number; scalefactor: number }): Detection[];
  cluster_detections(d: Detection[], iou: number): Detection[];
};
const { unpack_cascade, run_cascade, cluster_detections } = pico as unknown as Pico;

let classify: Promise<Classify> | null = null;
const load = () =>
  (classify ??= readFile(path.join(process.cwd(), "lib/pico/facefinder")).then((b) => unpack_cascade(new Int8Array(b))));

const WIDTH = 384; // search on a small grey copy: fast, and enough for a face in a full-length photo
const MIN_SCORE = 20; // pico's still-photo example uses 5; a clear face scores 60 and more, chance hits under 10

export async function findFace(photo: Buffer): Promise<Face | null> {
  const { data, info } = await sharp(photo).resize({ width: WIDTH }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const image = { pixels: new Uint8Array(data), nrows: info.height, ncols: info.width, ldim: info.width };
  const hits = run_cascade(image, await load(), { shiftfactor: 0.1, minsize: 24, maxsize: 384, scalefactor: 1.1 });
  const best = cluster_detections(hits, 0.2).sort((a, b) => b[3] - a[3])[0];
  if (!best || best[3] < MIN_SCORE) return null;
  const k = (await sharp(photo).metadata()).width / WIDTH;
  return { y: best[0] * k, x: best[1] * k, size: best[2] * k };
}
