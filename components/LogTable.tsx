"use client";
import { useEffect, useState } from "react";
import { COPY, type Mode } from "@/lib/mode-copy";
import { showMode } from "./giftMode";

type Row = { seq: number; at: number; mode: string; gift_id?: string | null; method: string; path: string; idempotency_key: string | null; attempt: number; status: number | null; code: string | null; ms: number | null; consent: number | null; note: string | null };

export function LogTable() {
  const [data, setData] = useState<{ mode: Mode; scope: string; rows: Row[]; review: { id: string; state: string; needs_review: string }[] } | null>(null);
  const [denied, setDenied] = useState(false);
  const [admin, setAdmin] = useState("");
  useEffect(() => {
    let alive = true;
    // Scope: ?token=<gift token> shows one gift. The all-gifts view needs the admin token
    // (kept only in this tab's sessionStorage, sent as a header, never in the URL).
    const token = new URLSearchParams(window.location.search).get("token");
    let adm = "";
    try { adm = sessionStorage.getItem("giftfit-admin") || ""; } catch {}
    const load = async () => {
      // A lost connection is not an answer: keep what is shown, the next round asks again.
      const r = await fetch(token ? `/api/log?token=${encodeURIComponent(token)}` : "/api/log", { cache: "no-store", headers: adm ? { "x-admin-token": adm } : {} }).catch(() => null);
      if (!alive || !r) return;
      if (!r.ok) { setDenied(true); return; }
      setDenied(false);
      const d = await r.json();
      if (d.scope === "gift") showMode({ mode: d.mode, note: null });
      setData(d);
    };
    load();
    const t = setInterval(load, 3000);
    return () => { alive = false; clearInterval(t); showMode(null); };
  }, []);
  if (denied)
    return (
      <div className="card stack" data-testid="log-denied">
        <p>The request log is private to each gift. Open it from a gift page (&quot;Request log for this gift&quot;) or from demo mode.</p>
        <form className="row" onSubmit={(e) => { e.preventDefault(); try { sessionStorage.setItem("giftfit-admin", admin); } catch {} window.location.reload(); }}>
          <input type="password" aria-label="Admin token" placeholder="Admin token" value={admin} onChange={(e) => setAdmin(e.target.value)} autoComplete="off" />
          <button className="btn secondary">Open all gifts</button>
        </form>
      </div>
    );
  if (!data) return <p className="muted">Loading...</p>;
  return (
    <div className="stack">
      <p className="hero-sub">{COPY[data.mode].log}</p>
      <p className="note">{data.scope === "gift" ? "This gift" : "This server"}: <strong className="mono">{data.mode}</strong>{data.mode === "mock" ? " (in-process stand-in shaped to the published API)" : data.mode === "recorded" ? " (a replay, no requests)" : ""}</p>
      {data.scope === "all" && <div className="card">
        <strong>Needs review</strong>{" "}
        {data.review.length === 0 ? <span className="ok">✓ none</span> : (
          <ul>{data.review.map((r) => <li key={r.id} className="warn">{r.id.slice(0, 8)} · {r.state} · {r.needs_review}</li>)}</ul>
        )}
      </div>}
      <p className="note">Showing {data.scope === "all" ? "all gifts (admin)" : "this gift only"}.</p>
      <div className="scroll card">
        <table data-testid="log">
          <thead><tr><th>Time</th><th>Call</th><th>Idempotency-Key</th><th>Try</th><th>Status</th><th>Code</th><th>consent</th><th>ms</th><th>Gift</th></tr></thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.seq}>
                <td className="mono">{new Date(Number(r.at)).toLocaleTimeString()}</td>
                <td className="mono">{r.method} {r.path.replace(/\/tryons\/.+/, "/tryons/{id}")}</td>
                <td className="mono">{r.idempotency_key ?? "-"}</td>
                <td>{r.attempt > 1 ? <strong className="warn">retry {r.attempt - 1}</strong> : r.attempt}</td>
                <td className={r.mode === "recorded" ? "muted" : r.status && r.status < 300 ? "ok" : "error"}>{r.mode === "recorded" ? "replay" : r.status ?? (r.code === "NO_ANSWER" ? "-" : "net")}</td>
                <td className="mono">{r.code ?? ""}</td>
                <td>{r.consent === null ? "" : r.consent ? "true" : "false"}</td>
                <td>{r.ms}</td>
                <td className="mono">{r.gift_id?.slice(0, 8) ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
