import { afterLiveFailed, view } from "@/lib/gifts";
import { visitorHash } from "@/lib/live";
import { fail } from "@/lib/http";

// The live service failed: make this a sample gift. It starts again at the consent page, with the sample text.
export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await ctx.params;
    return Response.json(await view(await afterLiveFailed(token, "samples", visitorHash(req.headers)), "r"));
  } catch (e) {
    return fail(e);
  }
}
