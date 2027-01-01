import { LogTable } from "@/components/LogTable";
export const metadata = { title: "Giftfit request log" };
export default function Log() {
  return (
    <main className="wrap stack">
      <h1 style={{ fontSize: "2.4rem" }}>Request log</h1>
      <LogTable />
    </main>
  );
}
