import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import listing from "@/public/recorded/recorded.json";

// The real Clothsy AI results that a gift in mode "recorded" replays. The files ship with the app and are never changed.
export const recordedPiece = (garmentId: string) => listing.pieces.find((p) => p.garment === garmentId)!;
export const recordedPicture = (garmentId: string) => readFile(path.join(process.cwd(), "public/recorded", recordedPiece(garmentId).file));
