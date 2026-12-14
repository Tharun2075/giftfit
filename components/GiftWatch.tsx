"use client";
import { useState } from "react";
import { usePoll } from "./usePoll";
import { ProgressStrip } from "./ProgressStrip";
import { ResultReveal } from "./ResultReveal";

// Giver's screen. It never receives the selfie, only state and the captioned result.
export function GiftWatch({ token }: { token: string }) {
  const { gift, error, skew } = usePoll("g", token);
  const [copied, setCopied] = useState(false);
  if (error && !gift) return <p className="alert" role="alert">{error}</p>;
  if (!gift) return <p className="muted">Loading the gift...</p>;
  const link = typeof window !== "undefined" ? `${window.location.origin}${gift.recipientPath}` : gift.recipientPath!;
  const name = gift.recipientName;
  return (
    <div className="stack" data-testid="giver-watch" data-state={gift.state}>
      <p className="note">Your gift for {name}</p>
      {gift.state === "created" && (
        <div className="card stack">
          <h2>Send this link to {name}</h2>
          <div className="linkbox" data-testid="recipient-link">{link}</div>
          <div className="row">
            <button className="btn" onClick={async () => { await navigator.clipboard?.writeText(link).catch(() => {}); setCopied(true); }}>{copied ? "Copied" : "Copy link"}</button>
            <a className="btn secondary" href={gift.recipientPath} target="_blank" rel="noopener">Open as {name} (demo)</a>
          </div>
          <p className="note">Waiting for {name} to open it. They choose whether to try it on; nothing happens without their yes.</p>
        </div>
      )}
      {gift.state === "consented" && <div className="card"><h2>{name} said yes</h2><p className="muted">Waiting for {name}&apos;s selfie...</p></div>}
      {gift.state === "fitting" && <ProgressStrip gift={gift} skew={skew.current} who={`Waiting for ${name} to try it on`} />}
      {gift.state === "rejected" && <div className="card"><h2>{name} is retaking the photo</h2><p className="muted">The first photo could not be used. No credit was spent on it.</p></div>}
      {gift.state === "done" && (
        <div className="stack">
          <h2>{name} in the {gift.garment.title.toLowerCase()}</h2>
          <ResultReveal gift={gift} />
          <div className="row">
            <button className="btn">Wrap it ({gift.garment.price})</button>
          </div>
          <p className="note">This result disappears 24 hours after it was made.</p>
        </div>
      )}
      {gift.state === "declined" && <div className="card"><h2>{name} passed on this one</h2><p className="muted">No photo was taken. You could pick something else.</p></div>}
      {gift.state === "expired" && <div className="card" data-testid="expired"><h2>This fitting has expired</h2><p className="muted">Results are kept for 24 hours, links for 7 days.</p></div>}
    </div>
  );
}
