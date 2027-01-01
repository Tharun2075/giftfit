"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { GiftView } from "./types";
import { fetchRetry } from "./net";
import { showMode } from "./giftMode";

// Both phones poll the same gift. Fast while fitting, slower otherwise; stops when final.
export function usePoll(kind: "g" | "r", token: string) {
  const [gift, setGift] = useState<GiftView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const skew = useRef(0);
  const refresh = useCallback(async () => {
    try {
      const r = await fetchRetry(`/api/gifts/${kind}/${token}`, { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) return setError(j.error ?? "This gift link is not valid.");
      skew.current = j.serverNow - Date.now();
      setGift(j);
      setError(null);
    } catch {
      setError("Waking up, a few seconds...");
    }
  }, [kind, token]);
  useEffect(() => {
    let alive = true;
    let t: ReturnType<typeof setTimeout>;
    const loop = async () => {
      await refresh();
      if (!alive) return;
      t = setTimeout(loop, 2000);
    };
    loop();
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [refresh]);
  const mode = gift?.mode, note = gift?.modeNote ?? null;
  useEffect(() => {
    if (mode) showMode({ mode, note });
    return () => showMode(null);
  }, [mode, note]);
  return { gift, error, refresh, setGift, skew };
}
