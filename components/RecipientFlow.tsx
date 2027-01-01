"use client";
import { fetchRetry } from "./net";
import { useEffect, useRef, useState } from "react";
import { usePoll } from "./usePoll";
import { ProgressStrip } from "./ProgressStrip";
import { ResultReveal } from "./ResultReveal";
import { AFTER_LIVE, COPY, DEMO_COPY, HELD, LIVE_FAILED, OFF_NOTICE } from "@/lib/mode-copy";
import { DEMO_SELFIE } from "@/lib/demo";
import { useStepFocus } from "./useStepFocus";

// Shrink to <=1600 px JPEG in the browser: keeps it under 4 MB and drops EXIF/GPS.
async function toJpeg(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const s = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * s);
    c.height = Math.round(bmp.height * s);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("encode"))), "image/jpeg", 0.9));
  } catch {
    return file;
  }
}

export function RecipientFlow({ token }: { token: string }) {
  const { gift, error, refresh, setGift, skew } = usePoll("r", token);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  // A photo that waits on this phone until a server that has just started may begin try-ons.
  const [held, setHeld] = useState<{ photo: Blob; until: number } | null>(null);
  const [left, setLeft] = useState(0);
  const send = useRef<(photo: Blob) => void>(() => {});
  const open = gift?.state === "consented" || gift?.state === "rejected";
  useEffect(() => {
    if (!held) return;
    if (!open) return setHeld(null); // declined, deleted or expired meanwhile: drop the photo
    const tick = () => {
      const ms = held.until - Date.now();
      if (ms > 0) return setLeft(Math.ceil(ms / 1000));
      setHeld(null);
      send.current(held.photo);
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [held, open]);
  // On /demo this page sits in a frame: tell the page around it whether a piece is picked.
  const pick = gift?.state === "expired" ? undefined : gift?.pick;
  useEffect(() => {
    if (window.parent !== window) window.parent.postMessage({ giftfit: typeof pick === "number" ? "picked" : "unpicked" }, window.location.origin);
  }, [pick]);
  const root = useStepFocus(gift ? `${gift.state}:${gift.attempt}` : null);
  if (error && !gift) return <p className="alert" role="alert">{error}</p>;
  if (!gift) return <p className="muted">Opening your gift...</p>;
  const n = gift.shortlist.length;
  const copy = COPY[gift.mode];
  const retention = copy.retention(gift.giverName);
  const done = gift.fittings.filter((f) => f.state === "done");
  const afterLive = gift.mode === "mock" && gift.livePhoto; // an earlier photo went to Clothsy AI
  const missed = gift.fittings.filter((f) => f.state === "rejected");

  async function post(path: string, body?: BodyInit, json = true) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetchRetry(`/api/gifts/r/${token}/${path}`, {
        method: "POST",
        headers: json ? { "Content-Type": "application/json" } : undefined,
        body,
      }, (w) => w && setMsg("Waking up, a few seconds..."));
      const j = await r.json();
      if (j.code === "JUST_STARTED" && body instanceof FormData) setHeld({ photo: body.get("photo") as Blob, until: Date.now() + Number(j.waitMs) + 500 });
      else if (!r.ok) setMsg(j.error ?? "Something went wrong.");
      else setGift(j);
      if (!r.ok) await refresh();
    } catch {
      setMsg("Connection hiccup. Please tap again.");
    } finally {
      setBusy(false);
    }
  }
  async function onPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    await sendPhoto(await toJpeg(f));
  }
  async function sendPhoto(photo: Blob) {
    const fd = new FormData();
    fd.append("photo", photo, "me.jpg");
    await post("fit", fd, false);
  }
  send.current = sendPhoto;

  // A piece has left the catalogue: nothing to try on or pick, but saying no and deleting always work.
  if (gift.unavailable)
    return (
      <div className="stack" ref={root} data-testid="recipient" data-state={gift.state}>
        <div className="card stack" data-testid="unavailable">
          <h2 data-step tabIndex={-1}>{gift.unavailable}</h2>
          <p className="muted">So this gift from {gift.giverName} can&apos;t be {copy.gone} any more.</p>
          {afterLive ? <p className="note">{AFTER_LIVE.giver}</p> : gift.photoSent && copy.eraseNote && <p className="note">{copy.eraseNote}</p>}
          {gift.attempt > 0 ? (
            <button className="btn block" disabled={busy} onClick={() => post("erase")} data-testid="erase">{copy.eraseUnavailable}</button>
          ) : (
            <button className="btn quiet block" disabled={busy} onClick={() => post("decline")} data-testid="decline">No thanks, close this gift</button>
          )}
        </div>
        {msg && <p className="error" role="alert" data-testid="msg">{msg}</p>}
      </div>
    );

  return (
    <div className="stack" ref={root} data-testid="recipient" data-state={gift.state}>
      {gift.modeNote && !["declined", "expired"].includes(gift.state) && <p className="sample-notice" data-testid="mode-note">{OFF_NOTICE[gift.modeNote]}</p>}
      {gift.state === "created" && (
        <div className="stack">
          <h1 data-step tabIndex={-1} style={{ fontSize: "2.4rem" }}>{gift.giverName} picked {n > 1 ? `${n} pieces` : "something"} for you</h1>
          <div className={n > 1 ? "grid" : ""}>
            {gift.shortlist.map((sg) => (
              <div className="card side" key={sg.id} style={{ gridTemplateColumns: n > 1 ? "1fr" : "1fr 2fr" }}>
                <img src={sg.image} alt={`Product photo: ${sg.title}`} style={{ width: "100%", borderRadius: 8 }} />
                <div>
                  <h2 style={{ fontSize: "1.1rem" }}>{sg.title}</h2>
                  <p className="note">{sg.fabric}. {sg.fit}.</p>
                </div>
              </div>
            ))}
          </div>
          <div className="card stack">
            <p>{copy.invite(n, gift.giverName)} {copy.how(n)} You pick a favourite, and {gift.giverName} sees the results and your pick.</p>
            <ul className="retention" data-testid="retention">{retention.map((l) => <li key={l}>{l}</li>)}{afterLive && <li>{AFTER_LIVE.consent}</li>}</ul>
            <button className="btn block" disabled={busy} onClick={() => post("consent", JSON.stringify({ consent: true, adult: true, mode: gift.mode }))} data-testid="consent">
              {copy.agree(n)}
            </button>
            <button className="btn quiet block" disabled={busy} onClick={() => post("decline")} data-testid="decline">No thanks</button>
            <p className="note">Saying no is fine: {gift.giverName} only sees that you passed. No photo is taken.</p>
          </div>
        </div>
      )}

      {gift.liveFailed && (
        <div className="card stack" data-testid="live-failed">
          <h2 data-step tabIndex={-1}>{LIVE_FAILED.title}</h2>
          <p>{LIVE_FAILED.why[gift.liveFailed]} {LIVE_FAILED.photo(gift.photoSent)}{gift.noCredit ? ` ${LIVE_FAILED.noCredit}` : ""}</p>
          <div className="row">
            <button className="btn" disabled={busy} onClick={() => post("retry")} data-testid="live-retry">{LIVE_FAILED.again}</button>
            <button className="btn secondary" disabled={busy} onClick={() => post("samples")} data-testid="live-samples">{LIVE_FAILED.samples}</button>
          </div>
          <p className="note">{LIVE_FAILED.samplesNote}</p>
          <button className="btn quiet" disabled={busy} onClick={() => post("decline")}>Changed my mind, no thanks</button>
        </div>
      )}

      {gift.mode === "recorded" && gift.state === "consented" && (
        <div className="stack">
          <h2 data-step tabIndex={-1}>{DEMO_COPY.selfieTitle}</h2>
          <div className="card stack">
            <figure className="result chosen" data-testid="chosen-selfie">
              <img src={DEMO_SELFIE} width={1200} height={1600} alt="Selfie of Arjun, an AI-generated person, in front of a mirror" />
              <figcaption className="caption"><strong>{DEMO_COPY.selfieLabel}</strong></figcaption>
            </figure>
            <p className="note">{DEMO_COPY.selfieNote}</p>
            <button className="btn block" disabled={busy} onClick={() => post("fit", undefined, false)} data-testid="send-selfie">{DEMO_COPY.send}</button>
            <button className="btn quiet" disabled={busy} onClick={() => post("decline")} data-testid="decline">Changed my mind, no thanks</button>
          </div>
        </div>
      )}

      {gift.mode !== "recorded" && (gift.state === "consented" || (gift.state === "rejected" && !gift.liveFailed)) && (
        <div className="stack">
          <h2 data-step tabIndex={-1}>{gift.state === "rejected" ? "Let's try another photo" : "Now a selfie"}</h2>
          {gift.state === "rejected" && (
            <p className="alert" role="alert" data-testid="retake">
              {gift.rejectReason}{gift.noCredit ? copy.noCredit : ""} Stand back so your upper body shows, face the camera, just you in the frame.
            </p>
          )}
          <div className="card stack">
            <p className="note">Best: just you, facing the camera, upper body or full length, good light.</p>
            <div className="row">
              <label className="btn" style={{ marginBottom: 0 }}>
                Take a selfie
                <input type="file" accept="image/jpeg,image/png" capture="user" onChange={onPhoto} className="file" disabled={busy || !!held} data-testid="selfie" />
              </label>
              <label className="btn secondary" style={{ marginBottom: 0 }}>
                Upload a photo
                <input type="file" accept="image/jpeg,image/png" onChange={onPhoto} className="file" disabled={busy || !!held} data-testid="upload" />
              </label>
            </div>
            {busy && <p className="note" aria-live="polite">Sending your photo securely...</p>}
            {held && !busy && <p className="note" data-testid="held">{HELD(left)}</p>}
            <ul className="retention">{retention.map((l) => <li key={l}>{l}</li>)}</ul>
            <button className="btn quiet" disabled={busy} onClick={() => post("decline")}>Changed my mind, no thanks</button>
          </div>
        </div>
      )}

      {gift.state === "fitting" && <ProgressStrip gift={gift} skew={skew.current} who="you" />}

      {gift.state === "done" && (
        <div className="stack">
          <h2 data-step tabIndex={-1}>{n > 1 ? "Which one is you?" : copy.doneYou(gift.shortlist[0].title.toLowerCase())}</h2>
          <p className="note" data-testid="pick-status">
            {typeof gift.pick === "number" ? `You picked the ${gift.fittings.find((f) => f.idx === gift.pick)?.garment.title.toLowerCase()}. ${gift.giverName} can see it.` : gift.pick === "none" ? `You passed on these. ${gift.giverName} sees that none felt right.` : `Tap your favourite. ${gift.giverName} sees these pictures and your pick.`}
          </p>
          <div className="results">
            {done.map((f, i) => (
              <div key={f.idx} className={`pickcard${gift.pick === f.idx ? " picked" : ""}`}>
                <ResultReveal fit={f} mode={gift.mode} recipientName={gift.recipientName} delay={i * 0.12} />
                <button className={gift.pick === f.idx ? "btn block" : "btn secondary block"} disabled={busy} aria-pressed={gift.pick === f.idx} onClick={() => post("pick", JSON.stringify({ pick: f.idx }))} data-testid={`pick-${f.idx}`}>
                  {gift.pick === f.idx ? "Your pick" : "This one"}
                </button>
              </div>
            ))}
          </div>
          {missed.map((f) => <p key={f.idx} className="note" data-testid="missed">{copy.missed(f.garment.title.toLowerCase())}: {f.rejectReason}{f.noCredit ? copy.noCredit : ""}</p>)}
          <button className="btn quiet" disabled={busy} onClick={() => post("pick", JSON.stringify({ pick: "none" }))} data-testid="pick-none">None of these</button>
          <p className="note">{copy.kept}</p>
          <button className="btn quiet" disabled={busy} onClick={() => post("erase")} data-testid="erase">{copy.eraseResults}</button>
        </div>
      )}

      {gift.state === "declined" && <div className="card" data-testid="declined"><h2 data-step tabIndex={-1}>No problem</h2><p className="muted">You passed on this one. {afterLive ? AFTER_LIVE.closed : gift.photoSent ? copy.closed : "No photo was sent."}</p></div>}
      {gift.state === "expired" && <div className="card" data-testid="expired"><h2 data-step tabIndex={-1}>{gift.erased ? copy.erasedTitle ?? "Your results were deleted" : "This fitting has expired"}</h2><p className="muted">{afterLive ? AFTER_LIVE.closed : gift.erased ? copy.closed : copy.expired}</p></div>}
      {msg && <p className="error" role="alert" data-testid="msg">{msg}</p>}
    </div>
  );
}
