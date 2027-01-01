import { all, one, run } from "@/lib/db";
import { existsSync, readFileSync } from "node:fs";
import { fakeService, now, setClock } from "@/lib/clock";
import { mockCredits, setConfig } from "@/lib/mock-clothsy";

// Test-only hooks. Refused unless GIFTFIT_TEST_HOOKS=1, and in live mode also unless Clothsy is a fake on 127.0.0.1.
export async function POST(req: Request) {
  if (process.env.GIFTFIT_TEST_HOOKS !== "1" || (process.env.CLOTHSY_MODE === "live" && !fakeService()))
    return Response.json({ code: "NOT_FOUND" }, { status: 404 });
  const b = await req.json();
  switch (b.op) {
    case "clock": // move the app's clock; does nothing unless Clothsy is a fake on 127.0.0.1
      setClock(Number(b.offsetMs) || 0);
      return Response.json({ ok: fakeService(), now: now() });
    case "faults":
      await setConfig("create_faults", JSON.stringify(b.faults ?? []));
      await setConfig("result_faults", JSON.stringify(b.resultFaults ?? []));
      return Response.json({ ok: true });
    case "expire": {
      const col = b.kind === "g" ? "giver_token" : "recipient_token";
      await run(`UPDATE gifts SET expires_at=? WHERE ${col}=?`, [now() - 1000, b.token]);
      return Response.json({ ok: true });
    }
    case "retire-garment": { // as if the gift's first piece had left the catalogue since
      const g = await one<{ id: string; shortlist: string }>("SELECT id, shortlist FROM gifts WHERE recipient_token=?", [b.token]);
      await run("UPDATE gifts SET shortlist=? WHERE id=?", [JSON.stringify(["no-longer-sold", ...JSON.parse(g!.shortlist).slice(1)]), g!.id]);
      await run("UPDATE fittings SET garment_id='no-longer-sold' WHERE gift_id=? AND idx=0", [g!.id]);
      return Response.json({ ok: true });
    }
    case "gift": {
      const col = b.kind === "g" ? "giver_token" : "recipient_token";
      const g = await one<{ id: string; state: string; needs_review: string | null }>(`SELECT id, state, needs_review FROM gifts WHERE ${col}=?`, [b.token]);
      const fittings = g ? await all("SELECT idx, garment_id, state, idempotency_key, reject_code, needs_review, (result_jpeg IS NOT NULL) AS has_bytes, (result_alt IS NOT NULL) AS has_alt FROM fittings WHERE gift_id=? ORDER BY attempt, idx", [g.id]) : [];
      const log = g ? await all("SELECT method,path,idempotency_key,attempt,status,code,consent FROM request_log WHERE gift_id=? ORDER BY seq", [g.id]) : [];
      const charged = g
        ? await one<{ n: number }>(
            "SELECT COUNT(*) AS n FROM mock_jobs WHERE charged=1 AND idempotency_key LIKE ?",
            [`gf-${g.id}-%`],
          )
        : null;
      return Response.json({ id: g?.id, state: g?.state, needsReview: g?.needs_review ?? null, fittings, log, charged: Number(charged?.n ?? 0), credits: await mockCredits() });
    }
    case "selfie-bytes-in-our-tables": {
      // Proof helper: Giftfit's own gift rows hold no selfie bytes (only the vendor mock does).
      const cols = [...(await all("PRAGMA table_info(gifts)")), ...(await all("PRAGMA table_info(fittings)"))];
      return Response.json({ columns: cols.map((c) => (c as unknown as { name: string }).name) });
    }
    case "photos": {
      // Person photos still held: rows for one gift, rows in all, and which database files
      // (main, WAL, rollback journal) still contain the marker bytes put in the test photo.
      const col = b.kind === "g" ? "giver_token" : "recipient_token";
      const n = await one<{ n: number }>(`SELECT COUNT(*) AS n FROM mock_uploads WHERE kind='person' AND gift_id=(SELECT id FROM gifts WHERE ${col}=?)`, [b.token ?? ""]);
      const total = await one<{ n: number }>("SELECT COUNT(*) AS n FROM mock_uploads WHERE kind='person'");
      const file = (process.env.DATABASE_URL || "file:./data/giftfit.db").replace(/^file:/, "");
      const inFiles = ["", "-wal", "-journal"].filter((s) => existsSync(file + s) && readFileSync(file + s).includes(String(b.marker)));
      return Response.json({ rows: Number(n!.n), total: Number(total!.n), inFiles: inFiles.map((s) => s || "db"), fileFound: existsSync(file) });
    }
    case "age-photo":
      await run("UPDATE mock_uploads SET created_at=created_at-? WHERE kind='person' AND gift_id=(SELECT id FROM gifts WHERE recipient_token=?)", [b.ms, b.token]);
      return Response.json({ ok: true });
    case "no-cutout": // the stand-in finds a cut-out by the garment title it was sent
      await run("UPDATE mock_jobs SET title='A piece without a cut-out' WHERE id IN (SELECT job_id FROM fittings WHERE gift_id=(SELECT id FROM gifts WHERE recipient_token=?))", [b.token]);
      return Response.json({ ok: true });
    default:
      return Response.json({ code: "BAD_OP" }, { status: 400 });
  }
}
