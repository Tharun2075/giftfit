import { erase, view } from "@/lib/gifts";
import { fail } from "@/lib/http";

// Recipient's "delete my result now": the stored result is wiped at once.
export async function POST(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await ctx.params;
    return Response.json(await view(await erase(token), "r"));
  } catch (e) {
    return fail(e);
  }
}
