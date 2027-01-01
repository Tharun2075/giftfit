import "server-only";
import { Clothsy, ClothsyError } from "clothsy-ai";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { one, run } from "./db";
import { now } from "./clock";
import { mockFetch } from "./mock-clothsy";
import type { Garment } from "./garments";

// Adapter around the official clothsy-ai SDK (MIT). The SDK builds the real request
// shape, sends Idempotency-Key and retries 429/5xx with the SAME key. We hand it an
// instrumented fetch so every HTTP attempt (retries included) lands in request_log,
// and in mock mode that fetch is the in-process mock instead of the network.
// The key is read from process.env on the server only and never logged.

export type Mode = "mock" | "live";
/** What the SERVER is set to. Anything about a gift uses the gift's own mode (gifts.mode) instead. */
export function mode(): Mode {
  return process.env.CLOTHSY_MODE === "live" ? "live" : "mock";
}

// garment: this upload is one of our product pictures, not a person's photo.
// attempt: the gift's attempt this selfie belongs to.
// mode: the gift's mode. It decides which service is called, and it is what the log row says.
type Ctx = { mode: Mode; giftId?: string; garment?: boolean; attempt?: number; timeoutMs?: number; maxRetries?: number };

// Clothsy accepts 12 starts a minute per account. Every POST /tryons, the SDK's own retries included,
// takes a place first. The window is a little over a minute, because we count when a request leaves
// and Clothsy when it arrives.
const START_WINDOW_MS = 62_000;
async function startPlace(): Promise<boolean> {
  const t = now();
  const v = (process.env.LIVE_STARTS_PER_MINUTE ?? "").trim();
  const limit = /^[1-9]\d*$/.test(v) ? Number(v) : 12;
  const r = await run("INSERT INTO live_posts(at) SELECT ? WHERE (SELECT COUNT(*) FROM live_posts WHERE at>?) < ?", [t, t - START_WINDOW_MS, limit]);
  return r.rowsAffected === 1;
}

/** May this piece's try-on be started now? Only while its gift and the piece are still open. */
export async function mayStart(idempotencyKey: string): Promise<boolean> {
  return !!(await one(
    "SELECT 1 FROM fittings f JOIN gifts g ON g.id=f.gift_id AND g.attempt=f.attempt WHERE f.idempotency_key=? AND f.state='fitting' AND g.state='fitting' AND g.expires_at>?",
    [idempotencyKey, now()],
  ));
}

/**
 * The gate every request passes right before it leaves, the SDK's own retries included: once a
 * gift is closed (declined, erased, expired), no try-on is started and no selfie is sent for it.
 */
async function giftClosed(ctx: Ctx, method: string, p: string, key: string | null): Promise<boolean> {
  if (method !== "POST") return false;
  if (p.startsWith("/tryons")) return !(await mayStart(key ?? ""));
  if (p === "/images" && !ctx.garment)
    return !(await one("SELECT 1 FROM gifts WHERE id=? AND attempt=? AND state='fitting' AND expires_at>?", [ctx.giftId ?? "", ctx.attempt ?? -1, now()]));
  return false;
}

/** Strip any URL from free text (error strings can carry the secret resultUrl). */
export function scrubUrls(t: string): string {
  return t.replace(/https?:\/\/[^\s"')]+/gi, "<url>");
}

// logPath: a fixed label logged instead of the real path (the resultUrl is a secret link).
function loggingFetch(ctx: Ctx, base: typeof fetch, logPath?: string): typeof fetch {
  let refused: string | null = null; // the last answer, when it said that nothing was started
  return (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const p = logPath ?? url.pathname.replace(/^.*\/api\/v1/, "");
    const method = (init.method || "GET").toUpperCase();
    const headers = new Headers(init.headers);
    const key = headers.get("idempotency-key");
    let consent: number | null = null;
    let note: string | null = null;
    if (method === "POST" && p === "/tryons" && typeof init.body === "string") {
      try {
        const b = JSON.parse(init.body);
        consent = b.consent === true ? 1 : 0;
        note = `title="${String(b.title ?? "").slice(0, 120)}"`; // never image ids: the log is shown to users
      } catch {}
    }
    const prior = key
      ? await one<{ n: number }>("SELECT COUNT(*) AS n FROM request_log WHERE idempotency_key=? AND path=?", [key, p])
      : null;
    const attempt = Number(prior?.n ?? 0) + 1;
    // Not sent, so not logged. 409 is a status the SDK does not retry.
    if (await giftClosed(ctx, method, p, key)) return Response.json({ error: "This gift is closed.", code: "GIFT_CLOSED" }, { status: 409 });
    if (ctx.mode === "live" && method === "POST" && p === "/tryons" && !(await startPlace()))
      // No place for a retry: Clothsy's own refusal stands, or a dead service would look like a queue.
      return Response.json({ error: refused ? "The service refused this start." : "Waiting for a free place.", code: refused ?? "WAITING_TURN" }, { status: 409 });
    const t0 = now();
    let row: bigint | undefined;
    const log = async (status: number | null, code: string | null, ms: number | null, text: string | null) => {
      if (row !== undefined) return void (await run("UPDATE request_log SET status=?, code=?, ms=?, note=? WHERE seq=?", [status, code, ms, text, row]));
      const r = await run(
        "INSERT INTO request_log(at,mode,gift_id,method,path,idempotency_key,attempt,status,code,ms,consent,note) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        [t0, ctx.mode, ctx.giftId ?? null, method, p, key, attempt, status, code, ms, consent, text],
      );
      row = r.lastInsertRowid;
    };
    // A live start is written down before it leaves. If this server is killed while it is on its way,
    // the row stays without an answer, and nobody can later say that no credit was used.
    if (ctx.mode === "live" && method === "POST" && p === "/tryons") await log(null, "NO_ANSWER", null, note);
    let res: Response;
    try {
      res = await base(input as string, init);
    } catch (e) {
      await log(null, "NETWORK_ERROR", now() - t0, scrubUrls(String(e)).slice(0, 200));
      throw e;
    }
    let code: string | null = null;
    if (!res.ok) {
      try {
        code = (await res.clone().json()).code ?? null;
      } catch {}
    } else if (method === "GET" && p.startsWith("/tryons/")) {
      try {
        code = (await res.clone().json()).status ?? null; // pending | success | failed
      } catch {}
    }
    refused = code === "UNAVAILABLE" || code === "START_FAILED" ? code : null;
    const ra = res.headers.get("retry-after");
    await log(res.status, code, now() - t0, ra ? `${note ?? ""} retry-after=${ra}s`.trim() : note);
    return res;
  }) as typeof fetch;
}

export function client(ctx: Ctx): Clothsy {
  const m = ctx.mode;
  return new Clothsy({
    apiKey: m === "live" ? process.env.CLOTHSY_API_KEY : "mock_key_not_a_secret",
    baseUrl: process.env.CLOTHSY_BASE_URL || undefined,
    maxRetries: ctx.maxRetries ?? 2,
    timeoutMs: ctx.timeoutMs ?? 30_000,
    fetch: loggingFetch(ctx, m === "live" ? (globalThis.fetch.bind(globalThis) as typeof fetch) : (((i, n) => mockFetch(i, n, ctx)) as typeof fetch)),
  });
}

/** Garment images are uploaded once (free) and their img_ id reused for 23 h. */
export async function garmentImageId(g: Garment, ctx: Ctx): Promise<string> {
  const m = ctx.mode;
  const hit = await one<{ image_id: string; expires_at: number }>(
    "SELECT image_id, expires_at FROM garment_uploads WHERE garment_id=? AND mode=?",
    [g.id, m],
  );
  if (hit && Number(hit.expires_at) > now() + 60_000) return hit.image_id;
  const bytes = await readFile(path.join(process.cwd(), "public", g.image));
  const up = await client({ ...ctx, garment: true }).images.upload(new Uint8Array(bytes), { contentType: "image/jpeg", filename: `${g.id}.jpg` });
  const exp = Date.parse(up.expiresAt) - 3600_000;
  await run(
    "INSERT INTO garment_uploads(garment_id,mode,image_id,expires_at) VALUES(?,?,?,?) ON CONFLICT(garment_id,mode) DO UPDATE SET image_id=excluded.image_id, expires_at=excluded.expires_at",
    [g.id, m, up.id, exp],
  );
  return up.id;
}

// Far above any real result (a selfie is at most a few MB), far below what would hurt the server.
const MAX_RESULT_BYTES = 20 * 1024 * 1024;

/** What the bytes themselves say they are; the header is only a claim. */
export function imageType(b: Uint8Array): { type: string; ext: string } | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { type: "image/jpeg", ext: "jpg" };
  if (b[0] === 0x89 && ascii(1, 8) === "PNG\r\n\x1a\n") return { type: "image/png", ext: "png" };
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return { type: "image/webp", ext: "webp" };
  return null;
}

/**
 * Load the finished image from resultUrl (public, no key needed, valid 24 h).
 * ONE path in both modes: the same logged fetch, so the download shows in /log and
 * the mock's fault "RESULT_404" exercises exactly the code that runs live.
 * The bytes are returned exactly as they came: Clothsy's AI label is inside them.
 */
export async function resultBytes(resultUrl: string, ctx: Ctx): Promise<Buffer> {
  const base = ctx.mode === "live" ? (globalThis.fetch.bind(globalThis) as typeof fetch) : (mockFetch as typeof fetch);
  const r = await loggingFetch(ctx, base, "/result-download")(resultUrl, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`result download failed: HTTP ${r.status}`);
  if (Number(r.headers.get("content-length") ?? 0) > MAX_RESULT_BYTES) throw new Error("result download failed: too large");
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of (r.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > MAX_RESULT_BYTES) throw new Error("result download failed: too large"); // leaving the loop cancels the rest
    parts.push(chunk);
  }
  const bytes = Buffer.concat(parts);
  if (!imageType(bytes)) throw new Error("result download failed: not a JPEG, PNG or WebP picture");
  return bytes;
}

export function errCode(e: unknown): { code: string; message: string; status?: number } {
  if (e instanceof ClothsyError) return { code: String(e.code ?? "UNKNOWN"), message: e.message, status: e.status };
  return { code: "UNKNOWN", message: scrubUrls(e instanceof Error ? e.message : String(e)) };
}
