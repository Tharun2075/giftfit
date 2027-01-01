import { byToken, GiftError, startFit, startReplay, view } from "@/lib/gifts";
import { visitorHash } from "@/lib/live";
import { fail } from "@/lib/http";

export const maxDuration = 60; // SDK retries (Retry-After) can take a few seconds

/** Does the request carry anything at all? Reads no further than the first bytes. */
async function hasBytes(req: Request): Promise<boolean> {
  const r = req.body?.getReader();
  if (!r) return false;
  for (;;) {
    const { done, value } = await r.read();
    if (done) return false;
    if (!value.byteLength) continue;
    await r.cancel().catch(() => {});
    return true;
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await ctx.params;
    if ((await byToken("r", token))?.mode === "recorded") {
      if (await hasBytes(req)) throw new GiftError("NO_PHOTO_HERE", "This demo takes no photo. Nothing was kept.", 400);
      return Response.json(await view(await startReplay(token), "r"));
    }
    const form = await req.formData().catch(() => null); // not a form: same answer as a form without a photo
    const photo = form?.get("photo");
    if (!(photo instanceof Blob)) return Response.json({ error: "Add a photo.", code: "PHOTO_REQUIRED" }, { status: 400 });
    const g = await startFit(token, new Uint8Array(await photo.arrayBuffer()), photo.type || "image/jpeg", visitorHash(req.headers));
    return Response.json(await view(g, "r"));
  } catch (e) {
    return fail(e);
  }
}
