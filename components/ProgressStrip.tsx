"use client";
import { useEffect, useState } from "react";
import type { GiftView } from "./types";
import { COPY } from "@/lib/mode-copy";

// The masked wait: live seconds (live mode only, the mock delay is our own setting), a step strip, one row per shortlisted garment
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
  const steps = copy.steps(gift.fittings.filter((f) => f.state === "done").length, total);
  // Clothsy reports no progress, so live steps are timed. The stand-in's are real: photo in, then each piece.
  const live = gift.mode === "live";
  const step = !live ? steps.length - 1 : secs < 3 ? 0 : secs < 12 ? 1 : secs < 22 ? 2 : 3;
  const pct = live ? Math.min(96, Math.max((secs / 30) * 100, (ready / total) * 100)) : ((1 + ready) / (1 + total)) * 100;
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
      {total > 1 && (
        <ul className="fitlist" data-testid="fitlist">
          {gift.fittings.map((f) => (
            <li key={f.idx} className={f.state}>
              <span>{f.garment.title}</span>
              <span className="mono">{f.state === "fitting" ? copy.working : f.state === "done" ? "✓ ready" : "could not"}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="facts">
        <img src={g.image} alt="" />
        <div>
          <div className="fact">{g.title}</div>
          <div className="note">{fact}</div>
          <div className="note">{total > 1 ? `${total} pieces run side by side. ` : ""}{copy.speed}</div>
        </div>
      </div>
    </section>
  );
}
