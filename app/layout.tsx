import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Instrument_Serif } from "next/font/google";
import Link from "next/link";
import { headers } from "next/headers";
import { pageMode } from "@/lib/live";
import { byAnyToken } from "@/lib/gifts";
import { FooterMode } from "@/components/ModeText";
import { EarlyTaps } from "@/components/EarlyTaps";
import { EARLY } from "@/lib/early";
import { COPY, type Mode } from "@/lib/mode-copy";
import "./globals.css";

const display = Instrument_Serif({ weight: "400", subsets: ["latin"], variable: "--font-display" });
const body = Geist({ subsets: ["latin"], variable: "--font-body" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-mono" });

// headers(): read the mode when a page is asked for, not when the app was built.
// /demo and the pages of a recorded gift do not ask: that question would go to Clothsy AI. proxy.ts says which page this is.
async function modeNow(): Promise<Mode> {
  const h = await headers();
  const asked = new URL(h.get("x-giftfit-page") ?? "/", "http://giftfit.invalid");
  if (asked.pathname === "/demo") return "recorded";
  const token = asked.pathname === "/log" ? asked.searchParams.get("token") : /^\/[gr]\/([^/]+)/.exec(asked.pathname)?.[1];
  if (token && (await byAnyToken(token))?.mode === "recorded") return "recorded";
  return (await pageMode(h, 3)).mode;
}
export async function generateMetadata(): Promise<Metadata> {
  return { title: "Giftfit", description: COPY[await modeNow()].site };
}
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#FAF6F1" };

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const page = await modeNow();
  return (
    // App is light only (dark mode is in the cut list; it stays in BRAND.lock).
    <html lang="en" data-theme="light" className={`${display.variable} ${body.variable} ${mono.variable}`}>
      <body>
        <script dangerouslySetInnerHTML={{ __html: EARLY }} />
        <header className="top">
          {/* A full load: the footer's text belongs to the page that was asked for. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/" className="wordmark">
            <img src="/logo-mark.svg" alt="" width={34} height={34} />
            Giftfit
          </a>
          <nav className="nav">
            <Link href="/demo">Try the demo</Link>
          </nav>
        </header>
        {children}
        <footer>
          <div className="wrap stack">
            <p>
              Garment photos (Pexels licence): <a href="https://www.pexels.com/photo/oriental-dress-on-cloth-hanger-19895963/">Marcelo Verfe</a>,{" "}
              <a href="https://www.pexels.com/photo/shirt-on-hanger-on-branch-22441278/">dayong tien</a>,{" "}
              <a href="https://www.pexels.com/photo/t-shirt-hanging-on-branch-18186107/">dayong tien</a>,{" "}
              <a href="https://www.pexels.com/photo/brown-long-sleeve-shirt-hanging-on-black-metal-rack-7671168/">Ivan S</a>,{" "}
              <a href="https://www.pexels.com/photo/modern-black-leather-jacket-on-white-background-6044143/">Skylar Kang</a>,{" "}
              <a href="https://www.pexels.com/photo/red-t-shirt-on-gray-background-19895960/">Marcelo Verfe</a>, all via Pexels.
            </p>
            <FooterMode page={page} />
            <p>
              Your photo, your choice: say no before you send a photo, delete your results from your gift page, or write to the
              grievance and erasure contact at <span className="mono">info@thatched.ai</span>.
              Photos are never used for training by Giftfit.
            </p>
          </div>
        </footer>
        <EarlyTaps />
      </body>
    </html>
  );
}
