import "server-only";
import { createHmac } from "node:crypto";
import { one, run } from "./db";
import { client, errCode, mode, type Mode } from "./clothsy";

// Is the live service usable right now, and may this visitor still use it?
// The answers live in the database, so every route and every restart sees the same ones.
// "down": the service or its key does not work. "used_up": no credits, or one of our limits is reached.

export type OffReason = "down" | "used_up";

const OFF_MS = 5 * 60_000;
const CREDITS_MS = 60_000;
const DAY_MS = 24 * 3600_000;
const ACCOUNT_TIMEOUT_MS = 4_000;

/** A whole number from the environment; anything else (empty, text, negative) means the default. */
function envInt(name: string, dflt: number): number {
  const v = (process.env[name] ?? "").trim();
  return /^\d+$/.test(v) ? Number(v) : dflt;
}
const dailyLimit = () => envInt("LIVE_DAILY_TRYONS", 60);
const visitorLimit = () => envInt("LIVE_PER_VISITOR_TRYONS", 12);
const creditFloor = () => envInt("LIVE_CREDIT_FLOOR", 0);
const utcDay = (now: number) => now - (now % DAY_MS);

const get = (k: string) => one<{ v: string | null; at: number }>("SELECT v, at FROM live_state WHERE k=?", [k]);
const put = (k: string, v: string | null) =>
  run("INSERT INTO live_state(k,v,at) VALUES(?,?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, at=excluded.at", [k, v, Date.now()]);

/** Remember for 5 minutes that live does not work, then it is tried again. */
export async function setLiveOff(reason: OffReason) {
  await put("off", reason);
}

/**
 * Credits left, asked at most once a minute and one request at a time. null = no readable answer:
 * that alone does not turn live off, a real start will show whether the service works.
 */
const shared = globalThis as unknown as { giftfitCredits?: Promise<void> | null };
async function credits(): Promise<{ left: number; at: number } | null> {
  let c = await get("credits");
  if (!c || Date.now() - Number(c.at) > CREDITS_MS) {
    shared.giftfitCredits ??= ask().finally(() => (shared.giftfitCredits = null));
    await shared.giftfitCredits;
    c = await get("credits");
  }
  return c && c.v !== null ? { left: Number(c.v), at: Number(c.at) } : null;
}
async function ask() {
  try {
    const n = (await client({ mode: "live", timeoutMs: ACCOUNT_TIMEOUT_MS, maxRetries: 0 }).account.credits()) as unknown;
    const left = typeof n === "number" ? n : Number((n as { credits?: unknown } | null)?.credits ?? NaN);
    await put("credits", Number.isFinite(left) ? String(left) : null);
  } catch (e) {
    const { status } = errCode(e);
    if (status === 401 || status === 403) await setLiveOff("down");
    await put("credits", null);
  }
}

/** The address, only ever as a keyed hash. The key is not in the database, so the hash cannot be looked up from a copy of it. */
export function visitorHash(h: Headers): string {
  const addr = h.get("cf-connecting-ip") || h.get("x-forwarded-for")?.split(",")[0] || "unknown";
  return createHmac("sha256", `giftfit-visitor:${process.env.CLOTHSY_API_KEY ?? ""}`).update(addr.trim()).digest("hex");
}

/** Hashes are dropped after 24 hours; the bare count of starts stays for the daily limit. */
async function sweep(now: number) {
  await run("UPDATE live_starts SET visitor=NULL WHERE visitor IS NOT NULL AND at<=?", [now - DAY_MS]);
  await run("DELETE FROM live_starts WHERE at<=?", [now - 2 * DAY_MS]);
  await run("DELETE FROM live_posts WHERE at<=?", [now - DAY_MS]);
}

/** null = live works for `pieces` try-ons; otherwise why not. */
export async function liveOff(pieces: number, visitor?: string): Promise<OffReason | null> {
  if (mode() !== "live" || !process.env.CLOTHSY_API_KEY) return "down";
  const now = Date.now();
  await sweep(now);
  const offNow = async () => {
    const o = await get("off");
    return o?.v && Date.now() - Number(o.at) < OFF_MS ? (o.v as OffReason) : null;
  };
  const before = await offNow();
  if (before) return before;
  const day = await one<{ n: number }>("SELECT COUNT(*) AS n FROM live_starts WHERE at>=?", [utcDay(now)]);
  if (Number(day?.n) + pieces > dailyLimit()) return "used_up";
  if (visitor) {
    const mine = await one<{ n: number }>("SELECT COUNT(*) AS n FROM live_starts WHERE visitor=? AND at>?", [visitor, now - DAY_MS]);
    if (Number(mine?.n) + pieces > visitorLimit()) return "used_up";
  }
  const c = await credits();
  const after = await offNow(); // the key may just have been refused
  if (after) return after;
  if (c) {
    // Starts since the count was read have not been taken off it yet.
    const since = await one<{ n: number }>("SELECT COUNT(*) AS n FROM live_starts WHERE at>=?", [c.at]);
    if (c.left - Number(since?.n) - creditFloor() < pieces) {
      // Only an account that is really short turns live off for everybody.
      if (c.left - creditFloor() < pieces) await setLiveOff("used_up");
      return "used_up";
    }
  }
  return null;
}

/** What the pages without a gift should talk about: live only while live works. */
export async function pageMode(): Promise<Mode> {
  return mode() === "live" && !(await liveOff(1)) ? "live" : "mock";
}

/**
 * Take the places for these try-ons, all or none. One statement, so two gifts at once cannot
 * both take the last place.
 */
export async function reserveStarts(keys: string[], visitor: string): Promise<boolean> {
  const now = Date.now();
  const r = await run(
    `INSERT INTO live_starts(key,at,visitor)
     SELECT k.value, ?, ? FROM json_each(?) k
     WHERE (SELECT COUNT(*) FROM live_starts WHERE at>=?) + ? <= ?
       AND (SELECT COUNT(*) FROM live_starts WHERE visitor=? AND at>?) + ? <= ?`,
    [now, visitor, JSON.stringify(keys), utcDay(now), keys.length, dailyLimit(), visitor, now - DAY_MS, keys.length, visitorLimit()],
  );
  return r.rowsAffected === keys.length;
}

/** The service refused this start for certain, so its place is free again. */
export async function releaseStart(key: string) {
  await run("DELETE FROM live_starts WHERE key=?", [key]);
}
