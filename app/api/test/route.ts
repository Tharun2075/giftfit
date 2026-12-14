import { all, one, run } from "@/lib/db";
import { mockCredits, setConfig } from "@/lib/mock-clothsy";

// Test-only hooks. Refused unless GIFTFIT_TEST_HOOKS=1 and not in mock-less live mode.
export async function POST(req: Request) {
  if (process.env.GIFTFIT_TEST_HOOKS !== "1" || process.env.CLOTHSY_MODE === "live")
    return Response.json({ code: "NOT_FOUND" }, { status: 404 });
  const b = await req.json();
  switch (b.op) {
    case "faults":
      await setConfig("create_faults", JSON.stringify(b.faults ?? []));
      return Response.json({ ok: true });
    case "expire": {
      const col = b.kind === "g" ? "giver_token" : "recipient_token";
      await run(`UPDATE gifts SET expires_at=? WHERE ${col}=?`, [Date.now() - 1000, b.token]);
      return Response.json({ ok: true });
    }
    case "gift": {
      const col = b.kind === "g" ? "giver_token" : "recipient_token";
      const g = await one<{ id: string }>(`SELECT id FROM gifts WHERE ${col}=?`, [b.token]);
      const log = g ? await all("SELECT method,path,idempotency_key,attempt,status,code,consent FROM request_log WHERE gift_id=? ORDER BY seq", [g.id]) : [];
      const charged = g
        ? await one<{ n: number }>(
            "SELECT COUNT(*) AS n FROM mock_jobs WHERE charged=1 AND idempotency_key LIKE ?",
            [`gf-${g.id}-%`],
          )
        : null;
      return Response.json({ id: g?.id, log, charged: Number(charged?.n ?? 0), credits: await mockCredits() });
    }
    case "selfie-bytes-in-our-tables": {
      // Proof helper: Giftfit's own gift rows hold no selfie bytes (only the vendor mock does).
      const cols = await all("PRAGMA table_info(gifts)");
      return Response.json({ columns: cols.map((c) => (c as unknown as { name: string }).name) });
    }
    default:
      return Response.json({ code: "BAD_OP" }, { status: 400 });
  }
}
