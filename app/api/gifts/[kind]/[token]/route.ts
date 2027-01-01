import { advance, byToken, checkLive, view } from "@/lib/gifts";
import { visitorHash } from "@/lib/live";
import { fail, noStore } from "@/lib/http";

// Status poll used by both phones. Reading may move the gift on (lazy polling of Clothsy).
export async function GET(req: Request, ctx: { params: Promise<{ kind: string; token: string }> }) {
  try {
    const { kind, token } = await ctx.params;
    if (kind !== "g" && kind !== "r") return Response.json({ code: "NOT_FOUND" }, { status: 404 });
    const g = await byToken(kind, token);
    if (!g) return Response.json({ error: "This gift link is not valid.", code: "NOT_FOUND" }, { status: 404 });
    const cur = await advance(g);
    return Response.json(await view(kind === "r" ? await checkLive(cur, visitorHash(req.headers)) : cur, kind), { headers: noStore });
  } catch (e) {
    return fail(e);
  }
}
