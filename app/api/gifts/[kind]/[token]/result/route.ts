import { advance, byToken, resultJpeg } from "@/lib/gifts";
import { fail } from "@/lib/http";
import { imageType } from "@/lib/clothsy";
import { pictureMode } from "@/lib/caption";
import { COPY } from "@/lib/mode-copy";

// Serves only the finished picture: a live one byte for byte as Clothsy made it, a sample with its caption. There is no route that returns the selfie:
// live, it goes straight to Clothsy; mock, our stand-in holds it only while the gift is fitting.
export async function GET(req: Request, ctx: { params: Promise<{ kind: string; token: string }> }) {
  try {
    const { kind, token } = await ctx.params;
    if (kind !== "g" && kind !== "r") return new Response(null, { status: 404 });
    const g0 = await byToken(kind, token);
    if (!g0) return new Response(null, { status: 404 });
    const g = await advance(g0);
    if (g.state === "expired") return Response.json({ error: "This fitting has expired.", code: "EXPIRED" }, { status: 410 });
    const f = Number(new URL(req.url).searchParams.get("f") ?? "0");
    if (!Number.isInteger(f) || f < 0 || f > 2) return new Response(null, { status: 404 });
    const bytes = await resultJpeg(g, f);
    if (!bytes) return Response.json({ error: "No result yet.", code: "NOT_READY" }, { status: 404 });
    const kindOf = imageType(bytes) ?? { type: "image/jpeg", ext: "jpg" };
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": kindOf.type,
        "Cache-Control": "private, no-store",
        "Content-Disposition": `inline; filename="${COPY[pictureMode(bytes, g.mode)].file}.${kindOf.ext}"`,
        "X-Robots-Tag": "noindex",
      },
    });
  } catch (e) {
    return fail(e);
  }
}
