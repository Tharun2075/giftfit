import { connection } from "next/server";
import { mode } from "@/lib/clothsy";
import { COPY } from "@/lib/mode-copy";

// Server component: says at the top of the page that this is sample mode. Nothing in live mode.
export async function SampleNotice() {
  await connection();
  const notice = COPY[mode()].notice;
  return notice ? <p className="sample-notice" data-testid="sample-notice">{notice}</p> : null;
}
