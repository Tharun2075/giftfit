import { createGift } from "@/lib/gifts";
import { fail, jsonBody } from "@/lib/http";

export async function POST(req: Request) {
  try {
    const b = await jsonBody(req);
    const g = await createGift(String(b.giverName ?? ""), String(b.recipientName ?? ""), Array.isArray(b.garmentIds) ? b.garmentIds : [String(b.garmentId ?? "")]);
    return Response.json({ giverPath: `/g/${g.giver}`, recipientPath: `/r/${g.recipient}` }, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
