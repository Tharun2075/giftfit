import { DemoMode } from "@/components/DemoMode";
import { SampleNotice } from "@/components/SampleNotice";
export const metadata = { title: "Giftfit demo mode" };
export default function Demo() {
  return (
    <main className="wrap stack">
      <SampleNotice />
      <DemoMode />
    </main>
  );
}
