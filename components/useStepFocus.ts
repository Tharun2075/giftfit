"use client";
import { useEffect, useRef } from "react";

// When the screen moves to a new step, bring that step's heading ([data-step]) into view and
// give it focus, so nobody lands halfway down the page and screen readers announce the step.
// The first load is left alone. Scrolls this window only: /demo shows the page in a frame,
// and a frame the person is not using must not take the focus.
export function useStepFocus(step: string | null) {
  const root = useRef<HTMLDivElement>(null);
  const last = useRef<string | null>(null);
  useEffect(() => {
    const first = last.current === null;
    if (step === null || step === last.current) return;
    last.current = step;
    const h = root.current?.querySelector<HTMLElement>("[data-step]");
    if (first || !h) return;
    if (window.parent === window || document.hasFocus()) h.focus({ preventScroll: true });
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: Math.max(0, h.getBoundingClientRect().top + window.scrollY - 16), behavior: still ? "auto" : "smooth" });
  }, [step]);
  return root;
}
