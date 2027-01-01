"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { offered } from "@/lib/garments";
import { COPY, type Mode } from "@/lib/mode-copy";
import { fetchRetry, WAKING } from "./net";

export function GiverForm({ mode }: { mode: Exclude<Mode, "recorded"> }) {
  const router = useRouter();
  const [picked, setPicked] = useState<string[]>([]);
  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 3 ? p : [...p, id]));
  const [recipientName, setRecipientName] = useState("");
  const [giverName, setGiverName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!picked.length) return setError("Pick at least one garment.");
    setBusy(true);
    setError(null);
    let r: Response;
    try {
      r = await fetchRetry("/api/gifts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ garmentIds: picked, recipientName, giverName }) }, (w) => w && setError(WAKING));
    } catch {
      setBusy(false);
      return setError("We could not reach the server just now. Please try again.");
    }
    const j = await r.json();
    if (!r.ok) {
      if (j.code === "GARMENT_NOT_LIVE") {
        setPicked((p) => p.filter((id) => offered("live").some((g) => g.id === id)));
        router.refresh(); // live is back since this page was opened: show its list and its words
      }
      setBusy(false);
      return setError(j.error);
    }
    setError(null);
    router.push(j.giverPath);
  }
  return (
    <form onSubmit={submit} className="stack" data-testid="giver-form">
      <h2>1. Shortlist up to 3 pieces</h2>
      <p className="counter" aria-live="polite" data-testid="counter">{picked.length} of 3 picked. {COPY[mode].counter}</p>
      <div className="grid" role="group" aria-label="Garments">
        {offered(mode).map((g) => (
          <button type="button" key={g.id} className="garment" aria-pressed={picked.includes(g.id)} disabled={!picked.includes(g.id) && picked.length >= 3} onClick={() => toggle(g.id)} data-garment={g.id}>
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
          <input id="rn" type="text" required maxLength={40} value={recipientName} onChange={(e) => setRecipientName(e.target.value)} placeholder="Arjun" autoComplete="off" />
        </div>
        <div>
          <label htmlFor="gn">Your name (shown to them)</label>
          <input id="gn" type="text" maxLength={40} value={giverName} onChange={(e) => setGiverName(e.target.value)} placeholder="Maya" autoComplete="off" />
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn block" disabled={busy} data-testid="make-link">{busy ? "Making the link..." : "Make the gift link"}</button>
      <p className="note">You see only the finished pictures of them and their pick, and only if they say yes. The selfie itself is never shown to you. {COPY[mode].perPiece}</p>
    </form>
  );
}
