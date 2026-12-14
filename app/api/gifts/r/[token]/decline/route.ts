import { decline, view } from "@/lib/gifts";
import { fail } from "@/lib/http";

export async function POST(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await ctx.params;
    return Response.json(await view(await decline(token), "r"));
  } catch (e) {
    return fail(e);
  }
}
