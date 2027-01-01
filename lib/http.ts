import "server-only";
import { GiftError } from "./gifts";

export function fail(e: unknown): Response {
  if (e instanceof GiftError) return Response.json({ error: e.message, code: e.code, ...(e.waitMs ? { waitMs: e.waitMs } : {}) }, { status: e.status });
  console.error(e);
  return Response.json({ error: "Something went wrong.", code: "SERVER_ERROR" }, { status: 500 });
}
/** The JSON object in the request. Anything else (broken JSON, a list, null) answers 400. */
export async function jsonBody(req: Request) {
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object" || Array.isArray(b)) throw new GiftError("BAD_JSON", "Send a JSON object.", 400);
  return b;
}
export const noStore = { "Cache-Control": "no-store" };
