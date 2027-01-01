"use client";
import { usePathname } from "next/navigation";
import { COPY, OFF_NOTICE } from "@/lib/mode-copy";
import { useShownMode, type Shown } from "./giftMode";

/** Footer line. On a gift's page it waits for the gift: the site may be live and this gift a sample. */
export function FooterMode({ page }: { page: Shown["mode"] }) {
  const gift = useShownMode();
  const path = usePathname();
  const mode = gift?.mode ?? (/^\/[gr]\//.test(path) ? null : path === "/demo" ? "recorded" : page);
  return <p data-testid="footer-mode">{mode ? COPY[mode].footer : ""}</p>;
}

/** Top of the page: these are samples, and why, if the site is live otherwise; or a recording. Nothing for live. */
export function ModeNotice({ page }: { page: Shown }) {
  const { mode, note } = useShownMode() ?? page;
  const notice = COPY[mode].notice;
  if (!notice) return null;
  return <p className="sample-notice" data-testid="sample-notice">{note ? `${OFF_NOTICE[note]} ` : ""}{notice}</p>;
}
