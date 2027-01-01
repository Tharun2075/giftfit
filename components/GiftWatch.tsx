"use client";
import { AFTER_LIVE, COPY, LIVE_FAILED, OFF_NOTICE } from "@/lib/mode-copy";
import { useState } from "react";
import { usePoll } from "./usePoll";
import { ProgressStrip } from "./ProgressStrip";
import { ResultReveal } from "./ResultReveal";

// Giver's screen. It never receives the selfie, only state, the captioned results and the pick.
export function GiftWatch({ token }: { token: string }) {
  const { gift, error, skew } = usePoll("g", token);
  const [copied, setCopied] = useState(false);
  const [wrapped, setWrapped] = useState<number | null>(null); // the piece that was wrapped; a new pick starts unwrapped
  if (error && !gift) return <p className="alert" role="alert">{error}</p>;
  if (!gift) return <p className="muted">Loading the gift...</p>;
  const link = typeof window !== "undefined" ? `${window.location.origin}${gift.recipientPath}` : gift.recipientPath!;
  const name = gift.recipientName;
  const n = gift.shortlist.length;
  const done = gift.fittings.filter((f) => f.state === "done");
  const missed = gift.fittings.filter((f) => f.state === "rejected");
  const picked = typeof gift.pick === "number" ? gift.fittings.find((f) => f.idx === gift.pick) : undefined;
  const copy = COPY[gift.mode];
  if (gift.unavailable)
    return (
      <div className="stack" data-testid="giver-watch" data-state={gift.state}>
        <div className="card stack" data-testid="unavailable">
          <h2>{gift.unavailable}</h2>
          <p className="muted">So your gift for {name} can&apos;t be {copy.gone} any more. You could pick something else.</p>
          <div className="row"><a className="btn secondary" href="/">Pick something else</a></div>
        </div>
      </div>
    );
  return (
    <div className="stack" data-testid="giver-watch" data-state={gift.state}>
      {gift.modeNote && <p className="sample-notice" data-testid="mode-note">{OFF_NOTICE[gift.modeNote]}</p>}
      {n > 0 && <p className="note">Your gift for {name}: {gift.shortlist.map((g) => g.title).join(", ")}</p>}
      {gift.state === "created" && (
        <div className="card stack">
          <h2>Send this link to {name}</h2>
          <div className="linkbox" data-testid="recipient-link">{link}</div>
          <div className="row">
            <button className="btn" onClick={async () => { await navigator.clipboard?.writeText(link).catch(() => {}); setCopied(true); }}>{copied ? "Copied" : "Copy link"}</button>
            <a className="btn secondary" href={gift.recipientPath} target="_blank" rel="noopener">Open as {name} (demo)</a>
          </div>
          <p className="note">Waiting for {name} to open it. {copy.choice(n)}</p>
        </div>
      )}
      {gift.state === "consented" && <div className="card"><h2>{name} said yes</h2><p className="muted">Waiting for {name}&apos;s selfie...</p></div>}
      {gift.state === "fitting" && <ProgressStrip gift={gift} skew={skew.current} who={name} />}
      {gift.liveFailed && <div className="card" data-testid="live-failed"><h2>{LIVE_FAILED.title}</h2><p className="muted">{LIVE_FAILED.why[gift.liveFailed]} {LIVE_FAILED.giver(name)}</p></div>}
      {gift.state === "rejected" && !gift.liveFailed && <div className="card"><h2>{name} is retaking the photo</h2><p className="muted">{copy.retake}</p></div>}
      {gift.state === "done" && (
        <div className="stack">
          <h2>{picked ? `${name} picked the ${picked.garment.title.toLowerCase()}` : gift.pick === "none" ? `${name} passed on these` : copy.doneFor(name, done.length)}</h2>
          <p className="note" data-testid="pick-status">
            {picked ? `${name}'s pick` : gift.pick === "none" ? "None felt right, so nothing to buy. You could pick something else." : `Waiting for ${name} to pick a favourite.`}
          </p>
          <div className="results">
            {done.map((f, i) => (
              <div key={f.idx} className={`pickcard${picked?.idx === f.idx ? " picked" : ""}`} data-testid={`giver-fit-${f.idx}`}>
                {picked?.idx === f.idx && <span className="badge" data-testid="picked-badge">{name}&apos;s pick</span>}
                <ResultReveal fit={f} mode={gift.mode} recipientName={name} delay={i * 0.12} />
              </div>
            ))}
          </div>
          {missed.map((f) => <p key={f.idx} className="note">{copy.missed(f.garment.title.toLowerCase())}.{f.noCredit ? copy.noCredit : ""}</p>)}
          {picked && (
            <div className="row">
              <button className={wrapped === picked.idx ? "btn secondary" : "btn"} aria-disabled={wrapped === picked.idx} onClick={() => setWrapped(picked.idx)} data-testid="wrap">
                {wrapped === picked.idx ? "✓ Wrapped" : `Wrap it (${picked.garment.price})`}
              </button>
              <p className="note" role="status" data-testid="wrap-status">
                {wrapped === picked.idx ? `Wrapped: the ${picked.garment.title.toLowerCase()} for ${name}. There is no shop behind this button, so nothing was bought or charged.` : ""}
              </p>
            </div>
          )}
          <p className="note">{copy.giverKept}</p>
        </div>
      )}
      {gift.state === "declined" && <div className="card"><h2>{name} passed on this one</h2><p className="muted">You could pick something else.</p></div>}
      {gift.state === "expired" && <div className="card" data-testid="expired"><h2>{gift.erased ? copy.giverErased.title : "This fitting has expired"}</h2><p className="muted">{gift.erased ? copy.giverErased.text(name) : copy.giverExpired}{gift.mode === "mock" && gift.livePhoto ? ` ${AFTER_LIVE.giver}` : ""}</p></div>}
      {gift.state !== "created" && <p className="note"><a href={`/log?token=${token}`}>Request log for this gift</a></p>}
    </div>
  );
}
