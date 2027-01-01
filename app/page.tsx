import { GiverForm } from "@/components/GiverForm";
import Link from "next/link";
import { headers } from "next/headers";
import { pageMode } from "@/lib/live";
import { mode } from "@/lib/clothsy";
import { COPY, DEMO_COPY } from "@/lib/mode-copy";
import { SampleNotice } from "@/components/SampleNotice";

export default async function Home() {
  const { mode: m } = await pageMode(await headers(), 3); // read when the page is asked for
  const copy = COPY[m];
  return (
    <main className="wrap stack">
      <section className="hero">
        <div className="stack">
          <h1>{copy.headline[0]}<br />{copy.headline[1]}</h1>
          <SampleNotice />
          <p className="hero-sub">{copy.pitch}</p>
          <p className="note">On your own? <Link href="/demo">Play both parts on one phone</Link>.</p>
        </div>
        {/* One finished gift from the recorded demo: the files are the ones Clothsy AI sent, unchanged.
            Not in sample mode, where no page may credit Clothsy AI. */}
        {mode() === "live" && <figure className="hero-gift" data-testid="home-result">
          <div className="src">
            <div className="pairlabel">Garment</div>
            <img src="/garments/tan-overshirt.jpg" width={800} height={1200} alt={DEMO_COPY.homeGarment} />
          </div>
          <div className="pairarrow" aria-hidden="true">→</div>
          <div>
            <div className="pairlabel">{DEMO_COPY.homeWho}</div>
            <div className="result">
              <img src="/recorded/tan-overshirt.jpg" width={1200} height={1600} alt={DEMO_COPY.homeAlt} />
              <span className="badge">{DEMO_COPY.homePick}</span>
            </div>
          </div>
          <figcaption className="note">{DEMO_COPY.homeCaption}</figcaption>
        </figure>}
      </section>
      <GiverForm mode={m} />
    </main>
  );
}
