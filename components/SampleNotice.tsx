import { headers } from "next/headers";
import { pageMode } from "@/lib/live";
import { ModeNotice } from "./ModeText";

// Says at the top of the page that new gifts get sample pictures, and why. Nothing while live works.
export async function SampleNotice() {
  const { mode, off } = await pageMode(await headers(), 3);
  return <ModeNotice page={{ mode, note: off }} />;
}
