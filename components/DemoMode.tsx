"use client";
import { useState } from "react";

// Play both parts on one phone: two live pages (giver + recipient) side by side on
// wide screens, as tabs on a phone. Both keep polling, so the handoff is visible.
export function DemoMode() {
  const [paths, setPaths] = useState<{ g: string; r: string } | null>(null);
  const [tab, setTab] = useState<"g" | "r">("r");
  const [busy, setBusy] = useState(false);
  async function start() {
    setBusy(true);
    const r = await fetch("/api/gifts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ garmentIds: ["printed-tunic", "white-mandarin-shirt", "burgundy-wrap-top"], recipientName: "Priya", giverName: "Tharun" }) });
    const j = await r.json();
    setPaths({ g: j.giverPath, r: j.recipientPath });
    setBusy(false);
  }
  if (!paths)
    return (
      <div className="stack narrow">
        <h1>Demo mode</h1>
        <p className="hero-sub">You play both people: Tharun shortlisted three pieces for Priya. Accept as Priya, add one photo, pick a favourite, and watch the results and the pick land on Tharun&apos;s screen.</p>
        <button className="btn block" onClick={start} disabled={busy} data-testid="demo-start">{busy ? "Setting up..." : "Start the demo"}</button>
        <p className="note">Use a photo of yourself (adults only). Under 60 seconds end to end.</p>
      </div>
    );
  return (
    <div>
      <p className="note"><a href={`/log?token=${paths.g.split("/").pop()}`} target="_blank" rel="noopener">Request log for this gift</a></p>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "r"} onClick={() => setTab("r")}>Priya&apos;s phone</button>
        <button role="tab" aria-selected={tab === "g"} onClick={() => setTab("g")}>Tharun&apos;s phone</button>
      </div>
      <div className="frames">
        <iframe title="Tharun's phone (giver)" src={paths.g} style={{ display: tab === "g" ? "block" : "none" }} />
        <iframe title="Priya's phone (recipient)" src={paths.r} style={{ display: tab === "r" ? "block" : "none" }} />
      </div>
    </div>
  );
}
