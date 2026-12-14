"use client";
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
  const g = gift.garment;

  async function post(path: string, body?: BodyInit, json = true) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch(`/api/gifts/r/${token}/${path}`, {
        method: "POST",
        headers: json ? { "Content-Type": "application/json" } : undefined,
        body,
      });
      const j = await r.json();
      if (!r.ok) setMsg(j.error ?? "Something went wrong.");
      else setGift(j);
      if (!r.ok) await refresh();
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
          <h1 style={{ fontSize: "2.4rem" }}>{gift.giverName} picked something for you</h1>
          <div className="card side">
            <img src={g.image} alt={`Product photo: ${g.title}`} style={{ width: "100%", borderRadius: 8 }} />
            <div>
              <h2 style={{ fontSize: "1.3rem" }}>{g.title}</h2>
              <p className="note">{g.fabric}. {g.fit}.</p>
            </div>
          </div>
          <div className="card stack">
            <p>See it on you before {gift.giverName} buys it. You take one selfie; an AI makes a try-on preview that you and {gift.giverName} both see.</p>
            <ul className="retention" data-testid="retention">{RETENTION.map((l) => <li key={l}>{l}</li>)}</ul>
            <button className="btn block" disabled={busy} onClick={() => post("consent", JSON.stringify({ consent: true, adult: true }))} data-testid="consent">
              I am 18 or over and agree to try it on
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

      {gift.state === "fitting" && <ProgressStrip gift={gift} skew={skew.current} who="Trying it on you" />}

      {gift.state === "done" && (
        <div className="stack">
          <h2>You in the {g.title.toLowerCase()}</h2>
          <ResultReveal gift={gift} />
          <p className="note">{gift.giverName} sees this same picture now. It is deleted after 24 hours.</p>
          <button className="btn quiet" disabled={busy} onClick={() => post("erase")} data-testid="erase">Delete my result now</button>
        </div>
      )}

      {gift.state === "declined" && <div className="card"><h2>No problem</h2><p className="muted">You passed on this one. No photo was taken.</p></div>}
      {gift.state === "expired" && <div className="card" data-testid="expired"><h2>This fitting has expired</h2><p className="muted">The result was deleted. Nothing about your photo is kept by Giftfit.</p></div>}
      {msg && <p className="error" role="alert" data-testid="msg">{msg}</p>}
    </div>
  );
}
