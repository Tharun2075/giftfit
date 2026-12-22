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
  garment: Garment;
  attempt: number;
  consentAt: number | null;
  fitStartedAt: number | null;
  fitSeconds: number | null;
  serverNow: number;
  expiresAt: number;
  rejectCode: string | null;
  rejectReason: string | null;
  pick: number | "none" | null;
  fittings: FittingView[];
  recipientPath?: string;
};
