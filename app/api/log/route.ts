import { all } from "@/lib/db";
import { mode } from "@/lib/clothsy";
import { noStore } from "@/lib/http";

// Request log: every Clothsy HTTP attempt (retries included). Never contains the key or images.
export async function GET() {
  const rows = await all(
    "SELECT seq,at,mode,gift_id,method,path,idempotency_key,attempt,status,code,ms,consent,note FROM request_log ORDER BY seq DESC LIMIT 300",
  );
  const review = await all("SELECT id, state, needs_review, updated_at FROM gifts WHERE needs_review IS NOT NULL ORDER BY updated_at DESC LIMIT 50");
  return Response.json({ mode: mode(), rows, review }, { headers: noStore });
}
