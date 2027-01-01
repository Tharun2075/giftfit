"use client";
import { useState } from "react";
import { fetchRetry, WAKING } from "./net";
import { showMode } from "./giftMode";

// Play both parts on one phone: two live pages (giver + recipient) side by side on
// wide screens, as tabs on a phone. Both keep polling, so the handoff is visible.
export function DemoMode() {
  const [paths, setPaths] = useState<{ g: string; r: string } | null>(null);
  const [tab, setTab] = useState<"g" | "r">("r");
  const [busy, setBusy] = useState(false);
  const [waking, setWaking] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function start() {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetchRetry("/api/gifts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ garmentIds: ["white-mandarin-shirt", "tan-overshirt", "grey-linen-henley"], recipientName: "Arjun", giverName: "Maya" }) }, setWaking);
      const j = await r.json();
      if (!r.ok) throw new Error("bad");
      showMode({ mode: j.mode, note: j.modeNote }); // the notice and footer around the two phones follow this gift
      setPaths({ g: j.giverPath, r: j.recipientPath });
    } catch {
      setErr("We could not reach the demo just now. Please tap Start the demo again.");
    }
    setBusy(false);
  }
  if (!paths)
    return (
      <div className="stack narrow">
        <h1>Demo mode</h1>
        <p className="hero-sub">You play both people: Maya shortlisted three pieces for Arjun. Accept as Arjun, add one photo, pick a favourite, and watch the results and the pick land on Maya&apos;s screen.</p>
        <button className="btn block" onClick={start} disabled={busy} data-testid="demo-start">{busy ? (waking ? WAKING : "Setting up...") : "Start the demo"}</button>
        {err && <p className="note" role="status" data-testid="demo-err">{err}</p>}
        <p className="note">Use a photo of yourself (adults only).</p>
      </div>
    );
  return (
    <div>
      <p className="note"><a href={`/log?token=${paths.g.split("/").pop()}`} target="_blank" rel="noopener">Request log for this gift</a></p>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "r"} onClick={() => setTab("r")}>Arjun&apos;s phone</button>
        <button role="tab" aria-selected={tab === "g"} onClick={() => setTab("g")}>Maya&apos;s phone</button>
      </div>
      <div className="frames">
        <iframe title="Maya's phone (giver)" src={paths.g} style={{ display: tab === "g" ? "block" : "none" }} />
        <iframe title="Arjun's phone (recipient)" src={paths.r} style={{ display: tab === "r" ? "block" : "none" }} />
      </div>
    </div>
  );
}
