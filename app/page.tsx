import { GiverForm } from "@/components/GiverForm";
import Link from "next/link";
import { connection } from "next/server";
import { mode } from "@/lib/clothsy";
import { COPY } from "@/lib/mode-copy";
import { SampleNotice } from "@/components/SampleNotice";

export default async function Home() {
  await connection(); // the mode is read when the page is asked for
  const m = mode(), copy = COPY[m];
  return (
    <main className="wrap stack">
      <section className="stack" style={{ marginBottom: 18 }}>
        <h1>{copy.headline[0]}<br />{copy.headline[1]}</h1>
        <SampleNotice />
        <p className="hero-sub">{copy.pitch}</p>
        <p className="note">On your own? <Link href="/demo">Play both parts on one phone</Link>.</p>
      </section>
      <GiverForm mode={m} />
    </main>
  );
}
