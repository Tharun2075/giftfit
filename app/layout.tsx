import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Instrument_Serif } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const display = Instrument_Serif({ weight: "400", subsets: ["latin"], variable: "--font-display" });
const body = Geist({ subsets: ["latin"], variable: "--font-body" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const metadata: Metadata = {
  title: "Giftfit",
  description: "Gift clothes they have already tried on. AI try-on by Clothsy AI.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#FAF6F1" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // App is light only (dark mode is in the cut list; it stays in BRAND.lock).
    <html lang="en" data-theme="light" className={`${display.variable} ${body.variable} ${mono.variable}`}>
      <body>
        <header className="top">
          <Link href="/" className="wordmark">
            <img src="/logo-mark.svg" alt="" width={34} height={34} />
            Giftfit
          </Link>
          <nav className="nav">
            <Link href="/demo">Demo mode</Link>
          </nav>
        </header>
        {children}
        <footer>
          <div className="wrap stack">
            <p>
              Garment photos (Pexels licence): <a href="https://www.pexels.com/photo/oriental-dress-on-cloth-hanger-19895963/">Marcelo Verfe</a>,{" "}
              <a href="https://www.pexels.com/photo/shirt-on-hanger-on-branch-22441278/">dayong tien</a>,{" "}
              <a href="https://www.pexels.com/photo/t-shirt-hanging-on-branch-18186107/">dayong tien</a>,{" "}
              <a href="https://www.pexels.com/photo/gray-shirt-lying-on-white-block-13094187/">Fahmi Garna</a>,{" "}
              <a href="https://www.pexels.com/photo/modern-black-leather-jacket-on-white-background-6044143/">Skylar Kang</a>,{" "}
              <a href="https://www.pexels.com/photo/red-t-shirt-on-gray-background-19895960/">Marcelo Verfe</a>, all via Pexels.
            </p>
            <p>Try-on by Clothsy AI. Every result is AI-generated: fit, colour and drape may differ from the real garment.</p>
            <p>
              Your photo, your choice: withdraw consent or erase a result at any time from your gift page, or write to the
              grievance and erasure contact at <span className="mono">privacy@giftfit.example</span> (placeholder until launch).
              Photos are never used for training by Giftfit.
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
