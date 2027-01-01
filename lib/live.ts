import "server-only";
import { createHmac } from "node:crypto";
import type { InValue } from "@libsql/client";
import { one, run } from "./db";
import { client, errCode, mode, type Mode } from "./clothsy";
import { now } from "./clock";

// Is the live service usable right now, and may this visitor still use it?
// The answers live in the database, so every route sees the same ones. The database itself is lost
// when free hosting restarts, so the lasting limit is a line under Clothsy's own credit number (creditLine).
// "down": the service or its key does not work. "used_up": no credits, or one of our limits is reached.

export type OffReason = "down" | "used_up";

const OFF_MS = 5 * 60_000;
const CREDITS_MS = 60_000;
// An unreadable answer is forgotten much sooner: every gift made until then is a sample gift for good.
const NO_CREDITS_MS = 15_000;
const DAY_MS = 24 * 3600_000;
const ACCOUNT_TIMEOUT_MS = 4_000;
// Up to three tries, but never longer than this together: a page may be waiting for the answer.
const ACCOUNT_TRIES = 3;
const ACCOUNT_TOTAL_MS = 5_000;
// A start whose end we never saw (its gift was closed) is counted as not yet charged for this long.
const UNSEEN_MS = 15 * 60_000;
// A new database cannot know of try-ons started just before it, and Clothsy charges them only when they end
// (21 s at most in our runs). So no start until they are in its credit number.
const SETTLE_MS = 2 * 60_000;

/** A whole number from the environment; anything else (empty, text, negative) means the default. */
function envInt(name: string, dflt: number): number {
  const v = (process.env[name] ?? "").trim();
  return /^\d+$/.test(v) ? Number(v) : dflt;
}
function envTime(name: string): number | null {
  const v = (process.env[name] ?? "").trim();
  const t = /^\d{4}-\d{2}-\d{2}/.test(v) ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : null;
}
const dailyLimit = () => envInt("LIVE_DAILY_TRYONS", 10);
const visitorLimit = () => envInt("LIVE_PER_VISITOR_TRYONS", 12);
const utcDay = (t: number) => t - (t % DAY_MS);

/**
 * Credits may never go below this. It is worked out from the date only, so a restart cannot reset it.
 * Until LIVE_RESERVE_UNTIL: the reserve, and the budget less one day's share for every day begun.
 * From then on the reserve itself is given out, one day's share a day.
 */
export function creditLine(t: number): number {
  const reserve = envInt("LIVE_RESERVE", 100);
  const until = envTime("LIVE_RESERVE_UNTIL") ?? Date.UTC(2027, 0, 22);
  const shareSince = (from: number) => dailyLimit() * Math.max(0, (utcDay(t) - utcDay(from)) / DAY_MS + 1);
  const from = envTime("LIVE_BUDGET_FROM");
  const budget = envInt("LIVE_BUDGET_CREDITS", -1);
  const line = t >= until ? reserve - shareSince(until) : Math.max(reserve, from === null || budget < 0 ? 0 : budget - shareSince(from));
  return Math.max(0, line, envInt("LIVE_CREDIT_FLOOR", 0));
}

/** What may never be used, not even by try-ons this database does not know of: the reserve while it is kept, or the fixed floor. */
function hardLine(t: number): number {
  const until = envTime("LIVE_RESERVE_UNTIL") ?? Date.UTC(2027, 0, 22);
  return Math.max(t < until ? envInt("LIVE_RESERVE", 100) : 0, envInt("LIVE_CREDIT_FLOOR", 0));
}

const shared = globalThis as unknown as { giftfitCredits?: Promise<unknown> | null; giftfitLiveSweep?: number; giftfitBudgetWarned?: boolean };

/** One clear line in the server log when the budget is not set. Called at server start. */
export function warnBudget() {
  if (mode() !== "live" || shared.giftfitBudgetWarned) return;
  if (envTime("LIVE_BUDGET_FROM") !== null && envInt("LIVE_BUDGET_CREDITS", -1) >= 0) return;
  shared.giftfitBudgetWarned = true;
  console.warn("Giftfit live mode: LIVE_BUDGET_FROM or LIVE_BUDGET_CREDITS is missing or unreadable. Only LIVE_RESERVE and the day count limit the try-ons, and the day count starts again when the local database is lost.");
}

const get = (k: string) => one<{ v: string | null; at: number }>("SELECT v, at FROM live_state WHERE k=?", [k]);
const put = (k: string, v: string | null, at = now()) =>
  run("INSERT INTO live_state(k,v,at) VALUES(?,?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, at=excluded.at", [k, v, at]);

/** Remember for 5 minutes that live does not work, then it is tried again. */
export async function setLiveOff(reason: OffReason) {
  await put("off", reason);
}
/** Every piece of a gift has just been started: live works. */
export async function setLiveOn() {
  await run("DELETE FROM live_state WHERE k='off'");
}

/** Credits left, asked at most once a minute and one request at a time. null = no readable answer. */
async function credits(fresh: boolean): Promise<number | null> {
  let c = await get("credits");
  const settled = Number((await get("born"))?.at ?? 0) + SETTLE_MS;
  const early = !!c && Number(c.at) < settled && now() >= settled; // read while an older server's try-ons could still be running
  if (!c || fresh || early || Math.abs(now() - Number(c.at)) > (c.v === null ? NO_CREDITS_MS : CREDITS_MS)) {
    shared.giftfitCredits ??= ask().finally(() => (shared.giftfitCredits = null));
    await shared.giftfitCredits;
    c = await get("credits");
  }
  return c && c.v !== null ? Number(c.v) : null;
}
async function ask(): Promise<unknown> {
  const end = Date.now() + ACCOUNT_TOTAL_MS;
  for (let tries = 1; ; tries++) {
    const at = now(); // before the question: a try-on that ends while we ask may not be in the answer
    try {
      const timeoutMs = Math.min(ACCOUNT_TIMEOUT_MS, end - Date.now());
      const n = (await client({ mode: "live", timeoutMs, maxRetries: 0 }).account.credits()) as unknown;
      const left = typeof n === "number" ? n : Number((n as { credits?: unknown } | null)?.credits ?? NaN);
      if (Number.isFinite(left)) return put("credits", String(left), at);
    } catch (e) {
      const { status } = errCode(e);
      if (status === 401 || status === 403) {
        await setLiveOff("down");
        return put("credits", null);
      }
    }
    // One bad answer is no outage: on 1 January 2027 a single 502 here turned a minute of new gifts into samples.
    if (tries >= ACCOUNT_TRIES || end - Date.now() < 800) return put("credits", null);
    await new Promise((r) => setTimeout(r, 300));
  }
}

/**
 * The address, only ever as a keyed hash. The key is not in the database, so the hash cannot be looked
 * up from a copy of it. A visitor can write any header they like, so only the one header that the host
 * in front of us sets itself is believed: LIVE_VISITOR_HEADER, or Cloudflare's on Render. Without one,
 * all visitors share one count.
 */
export function visitorHash(h: Headers): string {
  const name = process.env.LIVE_VISITOR_HEADER || (process.env.RENDER ? "cf-connecting-ip" : "");
  const addr = (name && h.get(name)?.trim()) || "everyone";
  return createHmac("sha256", `giftfit-visitor:${process.env.CLOTHSY_API_KEY ?? ""}`).update(addr).digest("hex");
}

/** Hashes are dropped after 24 hours; the bare count of starts stays for the daily limit. Runs on the sweeper's timer (gifts.ts). */
export async function sweepLive() {
  const t = now();
  if (Math.abs(t - (shared.giftfitLiveSweep ?? 0)) < 20_000) return;
  shared.giftfitLiveSweep = t;
  await run("UPDATE live_starts SET visitor=NULL WHERE visitor IS NOT NULL AND at<=?", [t - DAY_MS]);
  await run("DELETE FROM live_starts WHERE at<=?", [t - 2 * DAY_MS]);
  await run("DELETE FROM live_posts WHERE at<=?", [t - DAY_MS]);
}

// The limits as SQL, used for asking and for taking, so the two can never disagree.
// Credits: what Clothsy last reported, less every start that report may not include yet.
// A new database (free hosting loses the disk at a restart) cannot know what was still running before it,
// so for its first 15 minutes it stays one whole day's try-ons above the hard line.
type Cond = { sql: string; args: InValue[] };
const dayOk = (n: number, t: number): Cond => ({ sql: "(SELECT COUNT(*) FROM live_starts WHERE at>=?) + ? <= ?", args: [utcDay(t), n, dailyLimit()] });
const visitorOk = (n: number, t: number, visitor: string): Cond => ({
  sql: "(SELECT COUNT(*) FROM live_starts WHERE visitor=? AND at>?) + ? <= ?",
  args: [visitor, t - DAY_MS, n, visitorLimit()],
});
const creditsOk = (n: number, t: number): Cond => {
  const hard = hardLine(t);
  return {
    sql: `COALESCE((SELECT CAST(c.v AS INTEGER) - (SELECT COUNT(*) FROM live_starts s WHERE s.ended_at>=c.at
          OR (s.ended_at IS NULL AND (s.at>c.at-${UNSEEN_MS} OR EXISTS(SELECT 1 FROM fittings f WHERE f.idempotency_key=s.key AND f.state='fitting'))))
        FROM live_state c WHERE c.k='credits' AND c.v IS NOT NULL) - ?
        >= MAX(?, ? + CASE WHEN EXISTS(SELECT 1 FROM live_state WHERE k='born' AND at>?) THEN ? ELSE 0 END), 0)`,
    args: [n, creditLine(t), hard, t - UNSEEN_MS, hard > 0 ? dailyLimit() : 0],
  };
};
/** The first two minutes of a new database are over, and the credits were read after them. */
const settledOk = (t: number): Cond => ({
  sql: `NOT EXISTS(SELECT 1 FROM live_state b LEFT JOIN live_state c ON c.k='credits' WHERE b.k='born' AND (b.at>? OR COALESCE(c.at,0)<b.at+${SETTLE_MS}))`,
  args: [t - SETTLE_MS],
});
/** How long until this database may start try-ons; 0 = now. */
export async function settleMs(): Promise<number> {
  return Math.max(0, Number((await get("born"))?.at ?? 0) + SETTLE_MS - now());
}
const holds = async (c: Cond) => Number((await one<{ ok: number }>(`SELECT (${c.sql}) AS ok`, c.args))?.ok) === 1;

/**
 * null = live works for `pieces` try-ons; otherwise why not.
 * again: somebody asked for another try, so the 5-minute memory is skipped and the credits are read anew.
 */
export async function liveOff(pieces: number, visitor?: string, again = false): Promise<OffReason | null> {
  if (mode() !== "live" || !process.env.CLOTHSY_API_KEY) return "down";
  const asked = now();
  const remembered = async () => {
    const o = await get("off");
    if (!o?.v || Math.abs(now() - Number(o.at)) >= OFF_MS || (again && Number(o.at) < asked)) return null;
    return o.v as OffReason;
  };
  const before = await remembered();
  if (before) return before;
  if (!(await holds(dayOk(pieces, asked)))) return "used_up";
  if (visitor && !(await holds(visitorOk(pieces, asked, visitor)))) return "used_up";
  const left = await credits(again);
  const after = await remembered(); // the key may just have been refused
  if (after) return after;
  if (left === null) return "down"; // a start we cannot count is not made
  if (await holds(creditsOk(pieces, asked))) return null;
  if (left <= creditLine(asked)) await setLiveOff("used_up"); // not even one piece: off for everybody
  return "used_up";
}

/** The words for pages that belong to no gift: live only while a full shortlist would be tried on live. */
export async function pageMode(h: Headers, pieces: number): Promise<{ mode: Mode; off: OffReason | null }> {
  if (mode() !== "live") return { mode: "mock", off: null };
  const off = await liveOff(pieces, visitorHash(h));
  return { mode: off ? "mock" : "live", off };
}

/**
 * Take the places for these try-ons, all or none. One statement, so two gifts at once cannot
 * both take the last place.
 */
export async function reserveStarts(keys: string[], visitor: string): Promise<boolean> {
  const t = now();
  const conds = [dayOk(keys.length, t), visitorOk(keys.length, t, visitor), creditsOk(keys.length, t), settledOk(t)];
  const r = await run(
    `INSERT INTO live_starts(key,at,visitor) SELECT k.value, ?, ? FROM json_each(?) k WHERE ${conds.map((c) => c.sql).join(" AND ")}`,
    [t, visitor, JSON.stringify(keys), ...conds.flatMap((c) => c.args)],
  );
  return r.rowsAffected === keys.length;
}

// Calls after which a try-on may be running: accepted, no answer, or an error that does not say.
const MAY_RUN = `path='/tryons' AND mode='live'
  AND (status IS NULL OR status<400 OR (status>=500 AND COALESCE(code,'') NOT IN ('START_FAILED','UNAVAILABLE')))`;

/** True only when no call for this key can have started a try-on, so no credit can have been used. */
export async function neverStarted(key: string): Promise<boolean> {
  return !(await one(`SELECT 1 FROM request_log WHERE idempotency_key=? AND ${MAY_RUN}`, [key]));
}
/** The same for a whole gift, every attempt included. For gifts that no longer show their pieces. */
export async function giftNeverStarted(giftId: string): Promise<boolean> {
  return !(await one(`SELECT 1 FROM request_log WHERE gift_id=? AND ${MAY_RUN}`, [giftId]));
}
/** Give the place back, if the service refused this start for certain or was never asked. */
export async function releaseStart(key: string) {
  if (await neverStarted(key)) await run("DELETE FROM live_starts WHERE key=?", [key]);
}
/** Clothsy says this try-on has ended, so credits read from now on include it. */
export async function endStart(key: string) {
  await run("UPDATE live_starts SET ended_at=? WHERE key=? AND ended_at IS NULL", [now(), key]);
}
