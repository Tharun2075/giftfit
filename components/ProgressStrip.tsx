"use client";
import { useEffect, useState } from "react";
import type { GiftView } from "./types";
import { COPY, DEMO_COPY } from "@/lib/mode-copy";

// The wait: live seconds (live mode only, the mock delay is our own setting), a step strip, one row per shortlisted garment
// (fitting / ready / could not), and rotating garment facts.
export function ProgressStrip({ gift, skew, who }: { gift: GiftView; skew: number; who: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const copy = COPY[gift.mode];
  const secs = gift.fitStartedAt ? Math.max(0, Math.floor((now + skew - gift.fitStartedAt) / 1000)) : 0;
  const ready = gift.fittings.filter((f) => f.state !== "fitting").length;
  const total = gift.fittings.length || gift.shortlist.length;
  const live = gift.mode === "live", recorded = gift.mode === "recorded";
  const open = gift.fittings.filter((f) => f.state === "fitting");
  const turn = open.length > 0 && open.every((f) => f.waiting); // nothing is being fitted right now
  const steps = copy.steps(gift.fittings.filter((f) => f.state === "done").length, total);
  if (turn && ready === 0) steps.splice(1, 1);
  const step = steps.length - 1;
  // Clothsy reports no progress. A live piece usually takes 6 to 16 s (slowest measured 21 s), so the bar follows the clock: about half
  // at 6 s, 85% at 16 s, then ever slower. It is full only when this screen is gone.
  // A recorded gift takes the same time again, so it has the same bar.
  const pct = live || recorded ? Math.min(96, Math.max(96 * (1 - Math.exp(-secs / 7.5)), (ready / total) * 90)) : ((1 + ready) / (1 + total)) * 100;
  const slow = copy.slow.filter(([s]) => secs >= s).pop()?.[1];
  const g = gift.shortlist[Math.floor(secs / 8) % gift.shortlist.length];
  const facts = [`Fabric: ${g.fabric}`, `Fit: ${g.fit}`, `Care: ${g.care}`, `Sizes: ${g.sizes}`, `Price: ${g.price}`];
  const fact = facts[Math.floor(secs / 4) % facts.length];
  return (
    <section className="strip" aria-live="polite" data-testid="progress">
      <div className="strip-head">
        <strong data-step tabIndex={-1}>{copy.waiting(total, who)}</strong>
        {live && <span className="strip-secs" data-testid="secs">{secs} s</span>}
      </div>
      <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label="Fitting progress">
        <i style={{ width: `${pct}%` }} />
      </div>
      <div className="steps">
        {steps.map((s, i) => (
          <span key={s} className={i < step ? "done" : i === step ? "on" : ""}>{i < step ? "✓ " : ""}{s}</span>
        ))}
      </div>
      {slow && <p className="note strip-slow" data-testid="slow">{slow}</p>}
      {(total > 1 || turn) && (
        <ul className="fitlist" data-testid="fitlist">
          {gift.fittings.map((f) => (
            <li key={f.idx} className={f.state}>
              <span>{f.garment.title}{recorded && f.state === "done" && f.fitSeconds && <small className="measured" data-testid="measured">{DEMO_COPY.measured(f.fitSeconds)}</small>}</span>
              <span className="mono">{f.state === "fitting" ? (f.waiting ? copy.turn : copy.working) : f.state === "done" ? "✓ ready" : "could not"}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="facts">
        <img src={g.image} alt="" />
        <div>
          <div className="fact">{g.title}</div>
          <div className="note">{fact}</div>
          <div className="note">{!recorded && total > 1 && !open.some((f) => f.waiting) ? `${total} pieces run side by side. ` : ""}{copy.speed}</div>
        </div>
      </div>
    </section>
  );
}
