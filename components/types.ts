import type { Garment } from "@/lib/garments";
export type FittingView = {
  idx: number;
  garment: Garment;
  state: "fitting" | "done" | "rejected";
  fitSeconds: number | null;
  result: { src: string; alt: string } | null;
  rejectReason: string | null;
};
export type GiftView = {
  mode: "mock" | "live";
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
