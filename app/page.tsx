import { GiverForm } from "@/components/GiverForm";
import Link from "next/link";

export default function Home() {
  return (
    <main className="wrap stack">
      <section className="stack" style={{ marginBottom: 18 }}>
        <h1>Gift clothes they have<br />already tried on.</h1>
        <p className="hero-sub">Pick a piece, send a link. They tap once, take a selfie on their own phone, and the try-on lands on both screens before you pay.</p>
        <p className="note">On your own? <Link href="/demo">Play both parts on one phone</Link>.</p>
      </section>
      <GiverForm />
    </main>
  );
}
