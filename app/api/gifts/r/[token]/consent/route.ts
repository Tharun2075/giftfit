import { consent, view } from "@/lib/gifts";
import { fail } from "@/lib/http";

export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await ctx.params;
    const b = await req.json().catch(() => ({}));
    const { gift, already } = await consent(token, b, req.headers.get("user-agent") ?? "");
    return Response.json({ ...(await view(gift, "r")), already });
  } catch (e) {
    return fail(e);
  }
}
