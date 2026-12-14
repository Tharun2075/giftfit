import { advance, byToken, resultJpeg } from "@/lib/gifts";
import { fail } from "@/lib/http";

// Serves only the captioned try-on result. There is no route that returns the selfie:
// Giftfit never stores it (it goes straight to Clothsy as an upload).
export async function GET(_req: Request, ctx: { params: Promise<{ kind: string; token: string }> }) {
  try {
    const { kind, token } = await ctx.params;
    if (kind !== "g" && kind !== "r") return new Response(null, { status: 404 });
    const g0 = await byToken(kind, token);
    if (!g0) return new Response(null, { status: 404 });
    const g = await advance(g0);
    if (g.state === "expired") return Response.json({ error: "This fitting has expired.", code: "EXPIRED" }, { status: 410 });
    const bytes = await resultJpeg(g);
    if (!bytes) return Response.json({ error: "No result yet.", code: "NOT_READY" }, { status: 404 });
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, no-store",
        "Content-Disposition": `inline; filename="giftfit-ai-try-on.jpg"`,
        "X-Robots-Tag": "noindex",
      },
    });
  } catch (e) {
    return fail(e);
  }
}
