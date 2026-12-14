import { createGift } from "@/lib/gifts";
import { fail } from "@/lib/http";

export async function POST(req: Request) {
  try {
    const b = await req.json();
    const g = await createGift(String(b.giverName ?? ""), String(b.recipientName ?? ""), String(b.garmentId ?? ""));
    return Response.json({ giverPath: `/g/${g.giver}`, recipientPath: `/r/${g.recipient}` }, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
