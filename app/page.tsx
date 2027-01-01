import { GiverForm } from "@/components/GiverForm";
import Link from "next/link";
import { headers } from "next/headers";
import { pageMode } from "@/lib/live";
import { COPY } from "@/lib/mode-copy";
import { SampleNotice } from "@/components/SampleNotice";

export default async function Home() {
  const { mode: m } = await pageMode(await headers(), 3); // read when the page is asked for
  const copy = COPY[m];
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
