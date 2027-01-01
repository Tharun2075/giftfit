"use client";
import { useSyncExternalStore } from "react";
import type { Mode } from "@/lib/mode-copy";

// The mode of the gift on screen, for the parts of the page outside it (footer, notice).
// Those are drawn by the server before it is known which gift the page shows.
export type Shown = { mode: Mode; note: "down" | "used_up" | null };
let shown: Shown | null = null;
const listeners = new Set<() => void>();
export function showMode(next: Shown | null) {
  if (shown?.mode === next?.mode && shown?.note === next?.note) return;
  shown = next;
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const useShownMode = () => useSyncExternalStore(subscribe, () => shown, () => null);
