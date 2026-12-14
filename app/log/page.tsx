import { LogTable } from "@/components/LogTable";
export const metadata = { title: "Giftfit request log" };
export default function Log() {
  return (
    <main className="wrap stack">
      <h1 style={{ fontSize: "2.4rem" }}>Request log</h1>
      <p className="hero-sub">Every call Giftfit makes to the Clothsy AI API, retries included. Same Idempotency-Key on a retry means one try-on and at most one credit.</p>
      <LogTable />
    </main>
  );
}
