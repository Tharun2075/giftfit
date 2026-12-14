import "server-only";
import { GiftError } from "./gifts";

export function fail(e: unknown): Response {
  if (e instanceof GiftError) return Response.json({ error: e.message, code: e.code }, { status: e.status });
  console.error(e);
  return Response.json({ error: "Something went wrong.", code: "SERVER_ERROR" }, { status: 500 });
}
export const noStore = { "Cache-Control": "no-store" };
