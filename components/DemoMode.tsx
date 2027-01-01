"use client";
import { useEffect, useRef, useState } from "react";
import { fetchRetry, WAKING } from "./net";
import { showMode } from "./giftMode";
import { DEMO } from "@/lib/demo";
import { DEMO_COPY } from "@/lib/mode-copy";

// Play both parts on one phone: two live pages (giver + recipient) side by side on
// wide screens, as tabs on a phone. Both keep polling, so the handoff is visible.
// Start replays the recorded gift. The second choice makes a normal gift, for the visitor's own photo.
export function DemoMode({ site }: { site: "mock" | "live" }) {
  const [paths, setPaths] = useState<{ g: string; r: string } | null>(null);
  const [tab, setTab] = useState<"g" | "r">("r");
  const [busy, setBusy] = useState<"recorded" | "own" | null>(null);
  const [waking, setWaking] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // On a phone only one of the two screens shows, so after Arjun's pick a button leads to Maya's.
  const [picked, setPicked] = useState(false);
  const arjun = useRef<HTMLIFrameElement>(null), mayaTab = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== arjun.current?.contentWindow) return;
      if (e.data?.giftfit === "picked") setPicked(true);
      else if (e.data?.giftfit === "unpicked") setPicked(false);
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, []);
  function showMaya() {
    setTab("g");
    setPicked(false);
    mayaTab.current?.focus({ preventScroll: true });
    mayaTab.current?.scrollIntoView({ block: "start" });
  }
  async function start(kind: "recorded" | "own") {
    setBusy(kind);
    setErr(null);
    try {
      const r = await fetchRetry("/api/gifts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(kind === "recorded" ? { ...DEMO, mode: "recorded" } : DEMO) }, setWaking);
      const j = await r.json();
      if (!r.ok) throw new Error("bad");
      showMode({ mode: j.mode, note: j.modeNote }); // the notice and footer around the two phones follow this gift
      setPaths({ g: j.giverPath, r: j.recipientPath });
    } catch {
      setErr("We could not reach the demo just now. Please tap again.");
    }
    setBusy(null);
  }
  if (!paths)
    return (
      <div className="stack narrow">
        <h1>Demo mode</h1>
        <p className="hero-sub">{DEMO_COPY.intro}</p>
        <button className="btn block" onClick={() => start("recorded")} disabled={!!busy} data-testid="demo-start">{busy === "recorded" ? (waking ? WAKING : "Setting up...") : "Start the demo"}</button>
        {err && <p className="note" role="status" data-testid="demo-err">{err}</p>}
        <div className="own">
          <button className="btn secondary" onClick={() => start("own")} disabled={!!busy} data-testid="demo-own">{busy === "own" ? (waking ? WAKING : "Setting up...") : DEMO_COPY.own}</button>
          <p className="note" data-testid="demo-own-note">{DEMO_COPY.ownNote[site]}</p>
        </div>
      </div>
    );
  return (
    <div>
      <p className="note"><a href={`/log?token=${paths.g.split("/").pop()}`} target="_blank" rel="noopener">Request log for this gift</a></p>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "r"} onClick={() => setTab("r")}>Arjun&apos;s phone</button>
        <button role="tab" ref={mayaTab} aria-selected={tab === "g"} onClick={showMaya}>Maya&apos;s phone</button>
      </div>
      <div className="frames">
        <iframe title="Maya's phone (giver)" src={paths.g} style={{ display: tab === "g" ? "block" : "none" }} />
        <iframe ref={arjun} title="Arjun's phone (recipient)" src={paths.r} style={{ display: tab === "r" ? "block" : "none" }} />
      </div>
      <div className="handoff" role="status">
        {picked && tab === "r" && <button className="btn block" onClick={showMaya} data-testid="see-maya">{DEMO_COPY.handoff}</button>}
      </div>
    </div>
  );
}
