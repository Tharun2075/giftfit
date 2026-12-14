"use client";
import { useEffect, useRef } from "react";
import gsap from "gsap";
import type { GiftView } from "./types";

// The one signature effect: a tissue-paper fold lifts off the result (<600 ms).
// With prefers-reduced-motion the tissue is simply removed.
export function ResultReveal({ gift }: { gift: GiftView }) {
  const tissue = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = tissue.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.style.display = "none";
      return;
    }
    const tl = gsap.timeline({ delay: 0.15 });
    tl.to(el, { rotateX: -78, yPercent: -40, opacity: 0, duration: 0.55, ease: "power2.inOut", transformPerspective: 900 });
    tl.set(el, { display: "none" });
    return () => {
      tl.kill();
    };
  }, [gift.result?.src]);
  if (!gift.result) return null;
  return (
    <div className="side">
      <figure className="src" style={{ margin: 0 }}>
        <img src={gift.garment.image} alt={`Product photo: ${gift.garment.title}`} />
        <figcaption className="note">The garment</figcaption>
      </figure>
      <figure className="result" style={{ margin: 0 }} data-testid="result">
        <img src={gift.result.src} alt={gift.result.alt} data-testid="result-img" />
        <div className="tissue" ref={tissue} aria-hidden="true">for {gift.recipientName}</div>
        <figcaption className="caption" data-testid="caption">
          AI try-on - fit, colour and drape may differ.{gift.fitSeconds ? ` Fitted in ${gift.fitSeconds} s.` : ""}
        </figcaption>
      </figure>
    </div>
  );
}
