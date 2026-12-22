import "server-only";
import sharp from "sharp";
import { randomUUID } from "node:crypto";
import { one, run } from "./db";

// In-process stand-in for https://api.clothsyai.fabricvton.com/api/v1, shaped to
// the published docs (2026-12-14): POST /images (multipart `file`, 201 {id, expiresAt}),
// POST /tryons (Idempotency-Key 8-128 [A-Za-z0-9_-], JSON body, consent must be true,
// 202 {id, status:"pending", pollUrl}), GET /tryons/{id} ({id,status,resultUrl,message?}),
// GET /account. Errors are JSON {error, code}. The real SDK talks to it through its
// `fetch` option, so swapping to the live API is only CLOTHSY_MODE=live + a key.
//
// Fault injection (tests only): mock_config key "create_faults" holds a JSON array of
// codes consumed one per POST /tryons, e.g. ["RATE_LIMITED","RATE_LIMITED"].
// "result_faults" works the same for result downloads: ["RESULT_404"] makes the next
// GET of a resultUrl answer 404, as an expired or missing result would.

// Photos: a selfie is stored only while its gift is fitting. The gift's own state change
// deletes it (trigger in db.ts), and sweep() in gifts.ts ends fittings left unfinished.

/** Who is uploading. Anything not marked as our garment is treated as a person's photo. */
export type UploadCtx = { giftId?: string; garment?: boolean };

export const MOCK_RESULT_HOST = "mock.clothsy.invalid";

const ID_KEY_RE = /^[A-Za-z0-9_-]{8,128}$/;
const MAX_BYTES = 4 * 1024 * 1024;

const ERRORS: Record<string, [number, string]> = {
  MISSING_IDEMPOTENCY_KEY: [400, "Send an Idempotency-Key header of 8-128 letters, digits, _ or -."],
  INVALID_API_KEY: [401, "The API key is missing, malformed or revoked."],
  INSUFFICIENT_CREDITS: [402, "The account has no credits left."],
  CONSENT_REQUIRED: [403, "consent must be true."],
  NOT_FOUND: [404, "No try-on with that id belongs to this account."],
  IMAGE_TOO_LARGE: [413, "An image is larger than 4 MB."],
  UNSUPPORTED_IMAGE: [400, "An image isn't a JPEG or PNG."],
  INVALID_IMAGE_ID: [400, "An image id is unknown, older than 24 hours, or was uploaded by another account."],
  PERSON_PHOTO_REJECTED: [422, "Please use a clear photo of one adult person."],
  IMAGE_REJECTED: [422, "This image can't be used for a try-on."],
  GARMENT_REJECTED: [422, "This item isn't available for virtual try-on."],
  RATE_LIMITED: [429, "More than 12 try-ons started in a minute."],
  INTERNAL_ERROR: [500, "Something went wrong on our side."],
  START_FAILED: [502, "The try-on couldn't be started. No credit was used."],
  UNAVAILABLE: [503, "Try-on is briefly unavailable."],
};

function err(code: string, extraHeaders: Record<string, string> = {}): Response {
  const [status, error] = ERRORS[code] ?? [500, "Unknown"];
  return Response.json({ error, code }, { status, headers: extraHeaders });
}

async function getConfig(k: string): Promise<string | null> {
  const r = await one<{ v: string }>("SELECT v FROM mock_config WHERE k=?", [k]);
  return r?.v ?? null;
}
export async function setConfig(k: string, v: string) {
  await run("INSERT INTO mock_config(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", [k, v]);
}
async function popFault(k = "create_faults"): Promise<string | null> {
  // CAS on the stored text so parallel creates (shortlist) each take exactly one fault.
  for (let i = 0; i < 20; i++) {
    const raw = await getConfig(k);
    if (!raw) return null;
    const q: string[] = JSON.parse(raw);
    if (!q.length) return null;
    const next = q.shift()!;
    const r = await run("UPDATE mock_config SET v=? WHERE k=? AND v=?", [JSON.stringify(q), k, raw]);
    if (Number(r.rowsAffected) === 1) return next;
  }
  return null;
}
export async function mockCredits(): Promise<number> {
  return Number((await getConfig("credits")) ?? "100");
}

function isImage(b: Uint8Array): boolean {
  const jpeg = b[0] === 0xff && b[1] === 0xd8;
  const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  return jpeg || png;
}

const latency = () => Number(process.env.MOCK_LATENCY_MS ?? 7000);

export async function mockFetch(input: string | URL | Request, init: RequestInit = {}, ctx: UploadCtx = {}): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const path = url.pathname.replace(/^.*\/api\/v1/, "");
  const method = (init.method || "GET").toUpperCase();
  const headers = new Headers(init.headers);

  // resultUrl download: public URL, no auth header (like the real CDN link).
  if (url.hostname === MOCK_RESULT_HOST) {
    if (method !== "GET") return err("NOT_FOUND");
    const rf = await popFault("result_faults");
    if (rf === "RESULT_404") return Response.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404 });
    try {
      const bytes = await mockResultBytes(url.pathname.split("/").pop()!);
      if (rf === "RESULT_SLOW") await new Promise((r) => setTimeout(r, 4000)); // test T2g: picture made, download still in flight when the gift closes
      return new Response(new Uint8Array(bytes), { status: 200, headers: { "Content-Type": "image/jpeg" } });
    } catch {
      return Response.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404 });
    }
  }

  const auth = headers.get("authorization") || "";
  if (!/^Bearer \S{8,}$/.test(auth)) return err("INVALID_API_KEY");

  if (method === "POST" && path === "/images") {
    const form = init.body as FormData;
    const file = form?.get?.("file");
    if (!(file instanceof Blob)) return err("UNSUPPORTED_IMAGE");
    if (file.size > MAX_BYTES) return err("IMAGE_TOO_LARGE");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!isImage(bytes)) return err("UNSUPPORTED_IMAGE");
    const id = "img_mock_" + randomUUID().replace(/-/g, "");
    if (ctx.garment) {
      await run("INSERT INTO mock_uploads(id,kind,created_at,bytes) VALUES(?,'garment',?,?)", [id, Date.now(), bytes]);
    } else {
      // Stored only if the gift is still fitting: a photo can never land after the gift closed.
      const r = await run(
        "INSERT INTO mock_uploads(id,kind,gift_id,created_at,bytes) SELECT ?,'person',id,?,? FROM gifts WHERE id=? AND state='fitting'",
        [id, Date.now(), bytes, ctx.giftId ?? ""],
      );
      if (r.rowsAffected !== 1) return err("IMAGE_REJECTED");
    }
    return Response.json({ id, expiresAt: new Date(Date.now() + 864e5).toISOString() }, { status: 201 });
  }

  if (method === "POST" && path === "/tryons") {
    const key = headers.get("idempotency-key") || "";
    if (!ID_KEY_RE.test(key)) return err("MISSING_IDEMPOTENCY_KEY");
    // Same key again returns the original try-on and never charges twice.
    const existing = await one<{ id: string }>("SELECT id FROM mock_jobs WHERE idempotency_key=?", [key]);
    if (existing) return Response.json({ id: existing.id, status: "pending", pollUrl: `/api/v1/tryons/${existing.id}` }, { status: 202 });
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(String(init.body));
    } catch {
      return err("INTERNAL_ERROR");
    }
    if (body.consent !== true) return err("CONSENT_REQUIRED");
    const fault = await popFault();
    if (fault) return err(fault, fault === "RATE_LIMITED" ? { "Retry-After": "1" } : {});
    if ((await mockCredits()) <= 0) return err("INSUFFICIENT_CREDITS");
    const person = String(body.personImageId || "");
    const garment = String(body.garmentImageId || "");
    if (!person || !garment) return err("INVALID_IMAGE_ID");
    for (const id of [person, garment]) {
      if (!(await one("SELECT 1 FROM mock_uploads WHERE id=?", [id]))) return err("INVALID_IMAGE_ID");
    }
    const id = randomUUID();
    await run(
      "INSERT INTO mock_jobs(id,idempotency_key,person_image_id,garment_image_id,title,status,created_at) VALUES(?,?,?,?,?,?,?)",
      [id, key, person, garment, String(body.title || ""), "pending", Date.now()],
    );
    return Response.json({ id, status: "pending", pollUrl: `/api/v1/tryons/${id}` }, { status: 202 });
  }

  const m = path.match(/^\/tryons\/([\w-]+)$/);
  if (method === "GET" && m) {
    const job = await one<{ id: string; status: string; created_at: number; charged: number; message: string | null }>(
      "SELECT id,status,created_at,charged,message FROM mock_jobs WHERE id=?",
      [m[1]],
    );
    if (!job) return err("NOT_FOUND");
    if (job.status === "pending" && Date.now() - Number(job.created_at) >= latency()) {
      // Charge exactly once, when the try-on finishes.
      const upd = await run("UPDATE mock_jobs SET status='success', charged=1 WHERE id=? AND status='pending'", [job.id]);
      if (upd.rowsAffected === 1) await setConfig("credits", String((await mockCredits()) - 1));
      job.status = "success";
    }
    return Response.json({
      id: job.id,
      status: job.status,
      resultUrl: job.status === "success" ? `https://${MOCK_RESULT_HOST}/i/${job.id}` : null,
      ...(job.status === "failed" ? { message: job.message } : {}),
    });
  }

  if (method === "GET" && path === "/account") return Response.json({ credits: await mockCredits() });
  return err("NOT_FOUND");
}

/** The mock CDN's picture: a crude composite (garment over the person photo), clearly marked MOCK. */
async function mockResultBytes(id: string): Promise<Buffer> {
  const job = await one<{ person_image_id: string; garment_image_id: string }>(
    "SELECT person_image_id, garment_image_id FROM mock_jobs WHERE id=?",
    [id],
  );
  if (!job) throw new Error("mock result not found");
  const p = await one<{ bytes: ArrayBuffer }>("SELECT bytes FROM mock_uploads WHERE id=?", [job.person_image_id]);
  const g = await one<{ bytes: ArrayBuffer }>("SELECT bytes FROM mock_uploads WHERE id=?", [job.garment_image_id]);
  if (!p || !g) throw new Error("mock upload is gone"); // the gift closed and took its photo with it
  // Whole head in frame, never stretched. Taller than 3:4: keep the top, crop the feet end.
  // Wider than 3:4: keep the whole photo and pad below in the page colour (BRAND.lock light.bg).
  const src = Buffer.from(p.bytes);
  const { width, height } = (await sharp(src).metadata()).autoOrient;
  const person = await sharp(src)
    .autoOrient()
    .resize(768, 1024, { fit: width / height > 768 / 1024 ? "contain" : "cover", position: "top", background: "#FAF6F1" })
    .toBuffer();
  // PNG, not the input's JPEG: JPEG has no alpha, so the clear padding would turn into black bars.
  const garment = await sharp(Buffer.from(g.bytes))
    .resize(430, 573, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .ensureAlpha()
    .png()
    .toBuffer();
  const tag = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="40"><rect width="180" height="40" rx="6" fill="#16120F" fill-opacity="0.75"/><text x="90" y="26" font-family="Helvetica, Arial, sans-serif" font-size="16" fill="#FFFFFF" text-anchor="middle">MOCK RENDER</text></svg>`,
  );
  return sharp(person)
    .composite([
      { input: garment, left: 169, top: 300, blend: "multiply" },
      { input: tag, left: 16, top: 16 },
    ])
    .jpeg({ quality: 88 })
    .toBuffer();
}
