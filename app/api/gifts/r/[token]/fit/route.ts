import { startFit, view } from "@/lib/gifts";
import { visitorHash } from "@/lib/live";
import { fail } from "@/lib/http";

export const maxDuration = 60; // SDK retries (Retry-After) can take a few seconds

export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await ctx.params;
    const form = await req.formData().catch(() => null); // not a form: same answer as a form without a photo
    const photo = form?.get("photo");
    if (!(photo instanceof Blob)) return Response.json({ error: "Add a photo.", code: "PHOTO_REQUIRED" }, { status: 400 });
    const g = await startFit(token, new Uint8Array(await photo.arrayBuffer()), photo.type || "image/jpeg", visitorHash(req.headers));
    return Response.json(await view(g, "r"));
  } catch (e) {
    return fail(e);
  }
}
