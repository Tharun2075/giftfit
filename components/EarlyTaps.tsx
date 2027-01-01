"use client";
import { useEffect } from "react";

// On a slow line, or just after the free host wakes up, a page is drawn some seconds before its code runs. A tap in
// that gap was lost, and an early "Make the gift link" cleared the form. The small script in lib/early.ts runs with the
// first HTML: it keeps each tapped button and typed text in the page (a garment tapped twice is out again). EarlyTaps then hands
// them over, once.
type Early = { taps: HTMLButtonElement[]; fields: HTMLInputElement[]; stop: () => void };
declare global { interface Window { giftfitEarly?: Early } }

const setValue = (el: HTMLInputElement, v: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
};

export function EarlyTaps() {
  useEffect(() => {
    const early = window.giftfitEarly;
    if (!early) return;
    delete window.giftfitEarly;
    early.stop();
    const steps = [
      // Every value is read now: handing over the first field redraws the form and clears the others.
      ...early.fields.map((el) => [el, el.value] as const).map(([el, v]) => () => {
        setValue(el, ""); // React ignores an event that brings the value it already saw
        setValue(el, v);
      }),
      ...early.taps.map((el) => () => {
        el.removeAttribute("data-early");
        el.click();
      }),
    ];
    // One at a time, so that each tap sees what the one before it changed.
    const next = () => { const s = steps.shift(); if (s) { s(); setTimeout(next, 0); } };
    setTimeout(next, 0);
  }, []);
  return null;
}
