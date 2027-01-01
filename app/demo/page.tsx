import { DemoMode } from "@/components/DemoMode";
import { ModeNotice } from "@/components/ModeText";
import { mode } from "@/lib/clothsy";
import { COPY } from "@/lib/mode-copy";
export const metadata = { title: "Giftfit demo mode", description: COPY.recorded.site };
export default function Demo() {
  return (
    <main className="wrap stack">
      <ModeNotice page={{ mode: "recorded", note: null }} />
      <DemoMode site={mode()} />
    </main>
  );
}
