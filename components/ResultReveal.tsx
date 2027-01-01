"use client";
import { useEffect, useRef } from "react";
import gsap from "gsap";
import type { FittingView, GiftView } from "./types";
import { COPY } from "@/lib/mode-copy";

// The one signature effect: a tissue-paper fold lifts off each result (<600 ms).
// With prefers-reduced-motion the tissue is simply removed.
export function ResultReveal({ fit, mode, recipientName, delay = 0 }: { fit: FittingView; mode: GiftView["mode"]; recipientName: string; delay?: number }) {
  const tissue = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = tissue.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.style.display = "none";
      return;
    }
    const tl = gsap.timeline({ delay: 0.15 + delay });
    tl.to(el, { rotateX: -78, yPercent: -40, opacity: 0, duration: 0.55, ease: "power2.inOut", transformPerspective: 900 });
    tl.set(el, { display: "none" });
    return () => {
      tl.kill();
    };
  }, [fit.result?.src, delay]);
  if (!fit.result) return null;
  return (
    <div className="side" data-testid="pair">
      <figure className="src" style={{ margin: 0 }} data-testid="source">
        <div className="pairlabel">Garment</div>
        <img src={fit.garment.image} alt={`Product photo: ${fit.garment.title}`} data-testid="source-img" />
        <figcaption className="note" data-testid="source-name">{fit.garment.title}</figcaption>
      </figure>
      <div className="pairarrow" aria-hidden="true">{"\u2192"}</div>
      <figure className="result" style={{ margin: 0 }} data-testid="result">
        <div className="pairlabel" style={{ padding: "6px 12px 0" }}>{COPY[mode].resultOn(recipientName)}</div>
        <img src={fit.result.src} alt={fit.result.alt} data-testid="result-img" />
        <div className="tissue" ref={tissue} aria-hidden="true">for {recipientName}</div>
        <figcaption className="caption" data-testid="caption">
          {COPY[mode].caption}.{mode !== "mock" && fit.fitSeconds ? ` Fitted in ${fit.fitSeconds}\u00a0s.` : ""}
        </figcaption>
      </figure>
    </div>
  );
}
