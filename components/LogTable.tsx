"use client";
import { useEffect, useState } from "react";

type Row = { seq: number; at: number; mode: string; gift_id: string | null; method: string; path: string; idempotency_key: string | null; attempt: number; status: number | null; code: string | null; ms: number; consent: number | null; note: string | null };

export function LogTable() {
  const [data, setData] = useState<{ mode: string; rows: Row[]; review: { id: string; state: string; needs_review: string }[] } | null>(null);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const r = await fetch("/api/log", { cache: "no-store" });
      if (alive) setData(await r.json());
    };
    load();
    const t = setInterval(load, 3000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  if (!data) return <p className="muted">Loading...</p>;
  return (
    <div className="stack">
      <p className="note">Adapter mode: <strong className="mono">{data.mode}</strong>{data.mode === "mock" ? " (in-process stand-in shaped to the published API; swap with CLOTHSY_MODE=live)" : ""}</p>
      <div className="card">
        <strong>Needs review</strong>{" "}
        {data.review.length === 0 ? <span className="ok">✓ none</span> : (
          <ul>{data.review.map((r) => <li key={r.id} className="warn">{r.id.slice(0, 8)} · {r.state} · {r.needs_review}</li>)}</ul>
        )}
      </div>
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
                <td className={r.status && r.status < 300 ? "ok" : "error"}>{r.status ?? "net"}</td>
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
