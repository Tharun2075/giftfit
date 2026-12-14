"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { GARMENTS } from "@/lib/garments";

export function GiverForm() {
  const router = useRouter();
  const [garmentId, setGarmentId] = useState(GARMENTS[1].id);
  const [recipientName, setRecipientName] = useState("");
  const [giverName, setGiverName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await fetch("/api/gifts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ garmentId, recipientName, giverName }) });
    const j = await r.json();
    if (!r.ok) {
      setBusy(false);
      return setError(j.error);
    }
    router.push(j.giverPath);
  }
  return (
    <form onSubmit={submit} className="stack" data-testid="giver-form">
      <h2>1. Pick something for them</h2>
      <div className="grid" role="group" aria-label="Garments">
        {GARMENTS.map((g) => (
          <button type="button" key={g.id} className="garment" aria-pressed={g.id === garmentId} onClick={() => setGarmentId(g.id)} data-garment={g.id}>
            <img src={g.image} alt="" width={768} height={1024} />
            <div className="t">{g.title}</div>
            <div className="p">{g.price}</div>
          </button>
        ))}
      </div>
      <h2>2. Who is it for?</h2>
      <div className="two">
        <div>
          <label htmlFor="rn">Their first name</label>
          <input id="rn" type="text" required maxLength={40} value={recipientName} onChange={(e) => setRecipientName(e.target.value)} placeholder="Priya" autoComplete="off" />
        </div>
        <div>
          <label htmlFor="gn">Your name (shown to them)</label>
          <input id="gn" type="text" maxLength={40} value={giverName} onChange={(e) => setGiverName(e.target.value)} placeholder="Tharun" autoComplete="off" />
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn block" disabled={busy} data-testid="make-link">{busy ? "Making the link..." : "Make the gift link"}</button>
      <p className="note">You will never see their photo, only the try-on result, and only if they say yes.</p>
    </form>
  );
}
