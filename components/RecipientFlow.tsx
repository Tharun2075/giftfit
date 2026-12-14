"use client";
import { fetchRetry } from "./net";
import { useState } from "react";
import { usePoll } from "./usePoll";
import { ProgressStrip } from "./ProgressStrip";
import { ResultReveal } from "./ResultReveal";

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

const RETENTION = [
  "Your selfie goes only to the try-on service (Clothsy AI). Giftfit does not store it, and the giver never sees it.",
  "The try-on service deletes uploaded photos automatically within 35 days.",
  "The result is kept for 24 hours, then deleted. You can delete it sooner.",
  "Giftfit never uses your photo for training.",
];

export function RecipientFlow({ token }: { token: string }) {
  const { gift, error, refresh, setGift, skew } = usePoll("r", token);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  if (error && !gift) return <p className="alert" role="alert">{error}</p>;
  if (!gift) return <p className="muted">Opening your gift...</p>;
  const n = gift.shortlist.length;
  const done = gift.fittings.filter((f) => f.state === "done");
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
      if (!r.ok) setMsg(j.error ?? "Something went wrong.");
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
    const blob = await toJpeg(f);
    const fd = new FormData();
    fd.append("photo", blob, "me.jpg");
    await post("fit", fd, false);
  }

  return (
    <div className="stack" data-testid="recipient" data-state={gift.state}>
      {gift.state === "created" && (
        <div className="stack">
          <h1 style={{ fontSize: "2.4rem" }}>{gift.giverName} picked {n > 1 ? `${n} pieces` : "something"} for you</h1>
          <div className={n > 1 ? "grid" : ""}>
            {gift.shortlist.map((sg) => (
              <div className="card side" key={sg.id} style={n > 1 ? { gridTemplateColumns: "1fr" } : undefined}>
                <img src={sg.image} alt={`Product photo: ${sg.title}`} style={{ width: "100%", borderRadius: 8 }} />
                <div>
                  <h2 style={{ fontSize: "1.1rem" }}>{sg.title}</h2>
                  <p className="note">{sg.fabric}. {sg.fit}.</p>
                </div>
              </div>
            ))}
          </div>
          <div className="card stack">
            <p>See {n > 1 ? "them" : "it"} on you before {gift.giverName} buys. You take one selfie; an AI makes a try-on preview{n > 1 ? " of each piece" : ""}. You pick a favourite, and {gift.giverName} sees the results and your pick.</p>
            <ul className="retention" data-testid="retention">{RETENTION.map((l) => <li key={l}>{l}</li>)}</ul>
            <button className="btn block" disabled={busy} onClick={() => post("consent", JSON.stringify({ consent: true, adult: true }))} data-testid="consent">
              I am 18 or over and agree to try {n > 1 ? "them" : "it"} on
            </button>
            <button className="btn quiet block" disabled={busy} onClick={() => post("decline")} data-testid="decline">No thanks</button>
            <p className="note">Saying no is fine: {gift.giverName} only sees that you passed. No photo is taken.</p>
          </div>
        </div>
      )}

      {(gift.state === "consented" || gift.state === "rejected") && (
        <div className="stack">
          <h2>{gift.state === "rejected" ? "Let's try another photo" : "Now a selfie"}</h2>
          {gift.state === "rejected" && (
            <p className="alert" role="alert" data-testid="retake">
              {gift.rejectReason} No credit was used. Stand back so your upper body shows, face the camera, just you in the frame.
            </p>
          )}
          <div className="card stack">
            <p className="note">Best: just you, facing the camera, upper body or full length, good light.</p>
            <div className="row">
              <label className="btn" style={{ marginBottom: 0 }}>
                Take a selfie
                <input type="file" accept="image/jpeg,image/png" capture="user" onChange={onPhoto} hidden disabled={busy} />
              </label>
              <label className="btn secondary" style={{ marginBottom: 0 }}>
                Upload a photo
                <input type="file" accept="image/jpeg,image/png" onChange={onPhoto} hidden disabled={busy} data-testid="upload" />
              </label>
            </div>
            {busy && <p className="note" aria-live="polite">Sending your photo securely...</p>}
            <ul className="retention">{RETENTION.map((l) => <li key={l}>{l}</li>)}</ul>
            <button className="btn quiet" disabled={busy} onClick={() => post("decline")}>Changed my mind, no thanks</button>
          </div>
        </div>
      )}

      {gift.state === "fitting" && <ProgressStrip gift={gift} skew={skew.current} who={n > 1 ? `Trying ${n} pieces on you` : "Trying it on you"} />}

      {gift.state === "done" && (
        <div className="stack">
          <h2>{n > 1 ? "Which one is you?" : `You in the ${gift.shortlist[0].title.toLowerCase()}`}</h2>
          <p className="note" data-testid="pick-status">
            {typeof gift.pick === "number" ? `You picked the ${gift.fittings.find((f) => f.idx === gift.pick)?.garment.title.toLowerCase()}. ${gift.giverName} can see it.` : gift.pick === "none" ? `You passed on these. ${gift.giverName} sees that none felt right.` : `Tap your favourite. ${gift.giverName} sees these pictures and your pick.`}
          </p>
          <div className="results">
            {done.map((f, i) => (
              <div key={f.idx} className={`pickcard${gift.pick === f.idx ? " picked" : ""}`}>
                <ResultReveal fit={f} recipientName={gift.recipientName} delay={i * 0.12} />
                <button className={gift.pick === f.idx ? "btn block" : "btn secondary block"} disabled={busy} aria-pressed={gift.pick === f.idx} onClick={() => post("pick", JSON.stringify({ pick: f.idx }))} data-testid={`pick-${f.idx}`}>
                  {gift.pick === f.idx ? "Your pick" : "This one"}
                </button>
              </div>
            ))}
          </div>
          {missed.map((f) => <p key={f.idx} className="note" data-testid="missed">The {f.garment.title.toLowerCase()} could not be tried on: {f.rejectReason} No credit was used for it.</p>)}
          <button className="btn quiet" disabled={busy} onClick={() => post("pick", JSON.stringify({ pick: "none" }))} data-testid="pick-none">None of these</button>
          <p className="note">The pictures are deleted after 24 hours.</p>
          <button className="btn quiet" disabled={busy} onClick={() => post("erase")} data-testid="erase">Delete my results now</button>
        </div>
      )}

      {gift.state === "declined" && <div className="card"><h2>No problem</h2><p className="muted">You passed on this one. No photo was taken.</p></div>}
      {gift.state === "expired" && <div className="card" data-testid="expired"><h2>This fitting has expired</h2><p className="muted">The result was deleted. Nothing about your photo is kept by Giftfit.</p></div>}
      {msg && <p className="error" role="alert" data-testid="msg">{msg}</p>}
    </div>
  );
}
