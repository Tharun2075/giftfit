import { timingSafeEqual } from "node:crypto";
import { all } from "@/lib/db";
import { mode } from "@/lib/clothsy";
import { byAnyToken } from "@/lib/gifts";
import { noStore } from "@/lib/http";

// Request log: every Clothsy HTTP attempt (retries included). Never contains the key,
// image bytes or image ids.
//  - GET /api/log?token=<giver or recipient token>  -> only that gift's rows
//  - GET /api/log with header x-admin-token == LOG_ADMIN_TOKEN (server env) -> all gifts + review list
//  - anything else -> 404 (also when LOG_ADMIN_TOKEN is unset)
const COLS = "seq,at,mode,method,path,idempotency_key,attempt,status,code,ms,consent,note";
const notFound = () => Response.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404, headers: noStore });

function isAdmin(req: Request): boolean {
  const want = process.env.LOG_ADMIN_TOKEN || "";
  const got = req.headers.get("x-admin-token") || "";
  if (want.length < 16 || got.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

export async function GET(req: Request) {
  const t = new URL(req.url).searchParams.get("token");
  if (t) {
    const g = await byAnyToken(t);
    if (!g) return notFound();
    const rows = await all(`SELECT ${COLS} FROM request_log WHERE gift_id=? ORDER BY seq DESC LIMIT 300`, [g.id]);
    return Response.json({ mode: mode(), scope: "gift", rows, review: [] }, { headers: noStore });
  }
  if (!isAdmin(req)) return notFound();
  const rows = await all(`SELECT ${COLS}, gift_id FROM request_log ORDER BY seq DESC LIMIT 300`);
  const review = await all("SELECT id, state, needs_review, updated_at FROM gifts WHERE needs_review IS NOT NULL ORDER BY updated_at DESC LIMIT 50");
  return Response.json({ mode: mode(), scope: "all", rows, review }, { headers: noStore });
}
