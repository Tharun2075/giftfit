import { consent, view } from "@/lib/gifts";
import { visitorHash } from "@/lib/live";
import { fail, jsonBody } from "@/lib/http";

export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await ctx.params;
    const b = await jsonBody(req);
    const { gift, already } = await consent(token, b, req.headers.get("user-agent") ?? "", visitorHash(req.headers));
    return Response.json({ ...(await view(gift, "r")), already });
  } catch (e) {
    return fail(e);
  }
}
