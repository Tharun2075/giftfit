import { connection } from "next/server";
import { LogTable } from "@/components/LogTable";
import { mode } from "@/lib/clothsy";
import { COPY } from "@/lib/mode-copy";
export const metadata = { title: "Giftfit request log" };
export default async function Log() {
  await connection();
  return (
    <main className="wrap stack">
      <h1 style={{ fontSize: "2.4rem" }}>Request log</h1>
      <p className="hero-sub">{COPY[mode()].log}</p>
      <LogTable />
    </main>
  );
}
