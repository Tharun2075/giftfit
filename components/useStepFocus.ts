"use client";
import { useLayoutEffect, useRef } from "react";

// When the screen moves to a new step, bring that step's heading ([data-step]) into view and
// give it focus, so nobody lands halfway down the page and screen readers announce the step.
// The first load is left alone. Scrolls this window only: /demo shows the page in a frame,
// and a frame the person is not using must not take the focus.
export function useStepFocus(step: string | null) {
  const root = useRef<HTMLDivElement>(null);
  const last = useRef<string | null>(null);
  useLayoutEffect(() => { // before the new step is painted, so its first frame is already in the right place
    const first = last.current === null;
    if (step === null || step === last.current) return;
    last.current = step;
    const h = root.current?.querySelector<HTMLElement>("[data-step]");
    if (first || !h) return;
    if (window.parent === window || document.hasFocus()) h.focus({ preventScroll: true });
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Stop on a clean edge: the very top when the heading shows there anyway (or the page is too
    // short to bring it up), so the site header is never cut in half. Otherwise just above the heading.
    const box = h.getBoundingClientRect();
    const y = box.top + window.scrollY;
    const short = y - 16 > document.documentElement.scrollHeight - window.innerHeight && y + box.height <= window.innerHeight;
    // A short step after a long one: the browser has left us at its end, looking at the footer.
    // Start at the heading; the smooth scroll below only does the last bit.
    if (window.scrollY > y - 8) document.documentElement.scrollTop = y - 8;
    window.scrollTo({ top: y < window.innerHeight / 3 || short ? 0 : y - 16, behavior: still ? "auto" : "smooth" });
  }, [step]);
  return root;
}
