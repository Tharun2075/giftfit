import { GiverForm } from "@/components/GiverForm";
import Link from "next/link";
import { SampleNotice } from "@/components/SampleNotice";

export default function Home() {
  return (
    <main className="wrap stack">
      <section className="stack" style={{ marginBottom: 18 }}>
        <h1>Gift clothes they have<br />already tried on.</h1>
        <SampleNotice />
        <p className="hero-sub">Shortlist up to three pieces and send a link. They tap once, take one selfie on their own phone, see every piece on themselves and pick a favourite. You see the results and their pick before you pay.</p>
        <p className="note">On your own? <Link href="/demo">Play both parts on one phone</Link>.</p>
      </section>
      <GiverForm />
    </main>
  );
}
