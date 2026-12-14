import type { Garment } from "@/lib/garments";
export type GiftView = {
  state: "created" | "consented" | "fitting" | "done" | "rejected" | "declined" | "expired";
  version: number;
  giverName: string;
  recipientName: string;
  garment: Garment;
  attempt: number;
  consentAt: number | null;
  fitStartedAt: number | null;
  fitSeconds: number | null;
  serverNow: number;
  expiresAt: number;
  rejectCode: string | null;
  rejectReason: string | null;
  result: { src: string; alt: string } | null;
  recipientPath?: string;
};
