import { pick, view } from "@/lib/gifts";
import { fail } from "@/lib/http";

// Recipient taps a favourite try-on (index) or "none". The giver sees the pick.
export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await ctx.params;
    const b = await req.json().catch(() => ({}));
    return Response.json(await view(await pick(token, b.pick), "r"));
  } catch (e) {
    return fail(e);
  }
}
