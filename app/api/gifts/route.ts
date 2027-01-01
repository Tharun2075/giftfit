import { createGift } from "@/lib/gifts";
import { visitorHash } from "@/lib/live";
import { fail, jsonBody } from "@/lib/http";

export async function POST(req: Request) {
  try {
    const b = await jsonBody(req);
    const g = await createGift(String(b.giverName ?? ""), String(b.recipientName ?? ""), Array.isArray(b.garmentIds) ? b.garmentIds : [String(b.garmentId ?? "")], visitorHash(req.headers));
    return Response.json({ giverPath: `/g/${g.giver}`, recipientPath: `/r/${g.recipient}`, mode: g.mode, modeNote: g.note }, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
