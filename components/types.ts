import type { Garment } from "@/lib/garments";
import type { Mode } from "@/lib/mode-copy";
export type FittingView = {
  idx: number;
  garment: Garment;
  state: "fitting" | "done" | "rejected";
  fitSeconds: number | null;
  result: { src: string; alt: string } | null;
  rejectReason: string | null;
  /** Held back until a start is free (live only). */
  waiting: boolean;
  /** True only when no credit can have been used for this piece. */
  noCredit: boolean;
};
export type GiftView = {
  mode: Mode;
  /** Why this gift shows samples although the site is live. */
  modeNote: "down" | "used_up" | null;
  photoSent: boolean;
  livePhoto: boolean;
  /** The live service failed this gift after its yes. */
  liveFailed: "down" | "used_up" | null;
  noCredit: boolean;
  state: "created" | "consented" | "fitting" | "done" | "rejected" | "declined" | "expired";
  version: number;
  giverName: string;
  recipientName: string;
  shortlist: Garment[];
  /** Set when a piece has left the catalogue: show this message and the delete control only. */
  unavailable: string | null;
  attempt: number;
  consentAt: number | null;
  fitStartedAt: number | null;
  fitSeconds: number | null;
  serverNow: number;
  expiresAt: number;
  erased: boolean;
  rejectCode: string | null;
  rejectReason: string | null;
  pick: number | "none" | null;
  fittings: FittingView[];
  recipientPath?: string;
};
