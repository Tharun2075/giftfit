import { NextResponse, type NextRequest } from "next/server";

// Tells the root layout which page is asked for, so a page about a recorded gift never asks Clothsy AI for the credits left.
// The home page is in the list so that a value sent by a visitor is always overwritten.
export function proxy(req: NextRequest) {
  const headers = new Headers(req.headers);
  headers.set("x-giftfit-page", req.nextUrl.pathname + req.nextUrl.search);
  return NextResponse.next({ request: { headers } });
}
export const config = { matcher: ["/", "/demo", "/log", "/g/:path*", "/r/:path*"] };
