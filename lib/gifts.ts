import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import type { InValue } from "@libsql/client";
import { one, run } from "./db";
import { client, errCode, garmentImageId, resultBytes } from "./clothsy";
import { burnCaption } from "./caption";
import { garmentById, type Garment } from "./garments";

// Gift state machine. A state changes ONLY through cas(): an UPDATE guarded by
// `version = ? AND state = ?`. If two phones race, exactly one UPDATE matches and
// the other caller re-reads and sees the new state.
//
//   created ──consent──▶ consented ──photo──▶ fitting ──success──▶ done
//      │                    │                 │   ▲                 │
//      └──decline──▶ declined ◀──decline──────┤ rejected ──retake───┘(no)
//   any non-final ──time──▶ expired      done ──24 h / erase──▶ expired

export type State = "created" | "consented" | "fitting" | "done" | "rejected" | "declined" | "expired";

export type Gift = {
  id: string;
  giver_token: string;
  recipient_token: string;
  giver_name: string;
  recipient_name: string;
  garment_id: string;
  state: State;
  version: number;
  attempt: number;
  consent_at: number | null;
  consent_adult: number | null;
  person_image_id: string | null;
  job_id: string | null;
  idempotency_key: string | null;
  fit_started_at: number | null;
  last_poll_at: number | null;
  reject_code: string | null;
  reject_reason: string | null;
  result_alt: string | null;
  fit_seconds: number | null;
  needs_review: string | null;
  created_at: number;
  expires_at: number;
};

const COLS =
  "id,giver_token,recipient_token,giver_name,recipient_name,garment_id,state,version,attempt,consent_at,consent_adult,person_image_id,job_id,idempotency_key,fit_started_at,last_poll_at,reject_code,reject_reason,result_alt,fit_seconds,needs_review,created_at,expires_at";

export const LINK_TTL_MS = 7 * 864e5; // an unopened gift link lives 7 days
export const RESULT_TTL_MS = 864e5; // a result lives 24 h, like Clothsy's resultUrl
const POLL_GAP_MS = 2500; // Clothsy: poll every 2-3 s, 30/min per try-on
const RESUME_AFTER_MS = 15_000; // a fitting with no job id this long after start is resumed
const REVIEW_AFTER_MS = 5 * 60_000;

export class GiftError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

const token = () => randomBytes(18).toString("base64url");

export async function createGift(giverName: string, recipientName: string, garmentId: string) {
  const g = garmentById(garmentId);
  if (!g) throw new GiftError("UNKNOWN_GARMENT", "Pick one of the garments shown.");
  const clean = (s: string, max: number) => s.replace(/[<>\n\r]/g, "").trim().slice(0, max);
  const rn = clean(recipientName, 40);
  const gn = clean(giverName, 40) || "Someone";
  if (!rn) throw new GiftError("NAME_REQUIRED", "Add the recipient's first name.");
  const now = Date.now();
  const gift = { id: randomUUID(), giver: token(), recipient: token() };
  await run(
    "INSERT INTO gifts(id,giver_token,recipient_token,giver_name,recipient_name,garment_id,state,version,created_at,updated_at,expires_at) VALUES(?,?,?,?,?,?,'created',0,?,?,?)",
    [gift.id, gift.giver, gift.recipient, gn, rn, g.id, now, now, now + LINK_TTL_MS],
  );
  return gift;
}

export async function byToken(kind: "g" | "r", t: string): Promise<Gift | null> {
  if (!/^[\w-]{10,64}$/.test(t)) return null;
  const col = kind === "g" ? "giver_token" : "recipient_token";
  return one<Gift>(`SELECT ${COLS} FROM gifts WHERE ${col}=?`, [t]);
}

async function byId(id: string): Promise<Gift> {
  return (await one<Gift>(`SELECT ${COLS} FROM gifts WHERE id=?`, [id]))!;
}

/** Compare-and-set. Returns the updated gift, or null if someone else moved first. */
export async function cas(g: Gift, to: State, patch: Record<string, InValue> = {}): Promise<Gift | null> {
  const keys = Object.keys(patch);
  const sets = ["state=?", "version=version+1", "updated_at=?", ...keys.map((k) => `${k}=?`)].join(",");
  const r = await run(`UPDATE gifts SET ${sets} WHERE id=? AND version=? AND state=?`, [
    to,
    Date.now(),
    ...keys.map((k) => patch[k]),
    g.id,
    g.version,
    g.state,
  ]);
  return r.rowsAffected === 1 ? byId(g.id) : null;
}

export async function consent(t: string, body: { consent?: unknown; adult?: unknown }, device: string) {
  const g = await byToken("r", t);
  if (!g) throw new GiftError("NOT_FOUND", "This gift link is not valid.", 404);
  const cur = await advance(g);
  if (cur.state === "expired") throw new GiftError("EXPIRED", "This fitting has expired.", 410);
  if (body.consent !== true || body.adult !== true)
    throw new GiftError("CONSENT_REQUIRED", "Both the 18+ statement and consent are needed before any photo is used.", 403);
  if (cur.state !== "created") return { gift: cur, already: true };
  const next = await cas(cur, "consented", { consent_at: Date.now(), consent_adult: 1, consent_device: device.slice(0, 80) });
  return { gift: next ?? (await byId(g.id)), already: !next };
}

export async function decline(t: string) {
  const g = await byToken("r", t);
  if (!g) throw new GiftError("NOT_FOUND", "This gift link is not valid.", 404);
  if (!["created", "consented", "rejected"].includes(g.state)) return g;
  return (await cas(g, "declined", { person_image_id: null })) ?? byId(g.id);
}

export async function erase(t: string) {
  const g = await byToken("r", t);
  if (!g) throw new GiftError("NOT_FOUND", "This gift link is not valid.", 404);
  if (g.state === "expired") return g;
  return (await cas(g, "expired", { result_jpeg: null, person_image_id: null, needs_review: null })) ?? byId(g.id);
}

/** Recipient sends the selfie. Consent is checked here, before any Clothsy call. */
export async function startFit(t: string, photo: Uint8Array, contentType: string) {
  const g = await byToken("r", t);
  if (!g) throw new GiftError("NOT_FOUND", "This gift link is not valid.", 404);
  const cur = await advance(g);
  if (cur.state === "expired") throw new GiftError("EXPIRED", "This fitting has expired.", 410);
  if (!cur.consent_at || cur.consent_adult !== 1)
    throw new GiftError("CONSENT_REQUIRED", "Consent and the 18+ statement come first. No photo was sent.", 403);
  if (cur.state !== "consented" && cur.state !== "rejected")
    throw new GiftError("ALREADY_FITTING", "This gift is already being tried on.", 409);
  if (!/^image\/(jpeg|png)$/.test(contentType)) throw new GiftError("UNSUPPORTED_IMAGE", "Use a JPEG or PNG photo.", 400);
  if (photo.byteLength > 4 * 1024 * 1024) throw new GiftError("IMAGE_TOO_LARGE", "Photo is over 4 MB.", 413);

  const attempt = cur.attempt + 1;
  const key = `gf-${cur.id}-a${attempt}`;
  const fitting = await cas(cur, "fitting", {
    attempt,
    idempotency_key: key,
    fit_started_at: Date.now(),
    last_poll_at: null,
    job_id: null,
    person_image_id: null,
    reject_code: null,
    reject_reason: null,
  });
  if (!fitting) throw new GiftError("ALREADY_FITTING", "This gift is already being tried on.", 409);

  const garment = garmentById(fitting.garment_id)!;
  const c = client({ giftId: fitting.id });
  try {
    // The selfie goes straight to Clothsy; Giftfit keeps only the opaque img_ id.
    const up = await c.images.upload(photo, { contentType: contentType as "image/jpeg" | "image/png", filename: contentType === "image/png" ? "me.png" : "me.jpg" });
    await run("UPDATE gifts SET person_image_id=? WHERE id=? AND idempotency_key=?", [up.id, fitting.id, key]);
    await submit(fitting.id, key, up.id, garment);
  } catch (e) {
    await onStartError(fitting.id, key, e);
  }
  return advance(await byId(fitting.id));
}

async function submit(giftId: string, key: string, personImageId: string, garment: Garment) {
  const garmentId = await garmentImageId(garment, { giftId });
  const job = await client({ giftId }).tryons.create({
    person: { imageId: personImageId },
    garment: { imageId: garmentId },
    title: garment.title,
    consent: true,
    idempotencyKey: key,
  });
  await run("UPDATE gifts SET job_id=?, last_poll_at=? WHERE id=? AND idempotency_key=?", [job.id, Date.now(), giftId, key]);
}

const RETAKE = new Set(["PERSON_PHOTO_REJECTED", "IMAGE_REJECTED", "UNSUPPORTED_IMAGE", "IMAGE_TOO_LARGE", "INVALID_IMAGE_ID"]);
const TRANSIENT = new Set(["RATE_LIMITED", "INTERNAL_ERROR", "START_FAILED", "UNAVAILABLE", "CONNECTION_ERROR", "TIMEOUT"]);

async function onStartError(giftId: string, key: string, e: unknown) {
  const { code, message } = errCode(e);
  const g = await byId(giftId);
  if (g.state !== "fitting" || g.idempotency_key !== key) return;
  if (TRANSIENT.has(code) && g.person_image_id) return; // advance() resumes with the same key
  const reason = RETAKE.has(code)
    ? message
    : code === "GARMENT_REJECTED"
      ? "This garment can't be tried on virtually. Ask the giver to pick another."
      : "The fitting could not start. Please try again.";
  await cas(g, "rejected", {
    reject_code: code,
    reject_reason: reason,
    needs_review: RETAKE.has(code) ? null : `${code}: ${message}`.slice(0, 300),
  });
}

/** Lazy, serverless-friendly progress: every status read may move the gift on. */
export async function advance(g: Gift): Promise<Gift> {
  const now = Date.now();
  if (g.state !== "expired" && now > g.expires_at) {
    return (await cas(g, "expired", { result_jpeg: null, person_image_id: null })) ?? advance(await byId(g.id));
  }
  if (g.state !== "fitting") return g;

  // Claim the right to call Clothsy for this gift (at most one caller per 2.5 s).
  const claim = await run(
    "UPDATE gifts SET last_poll_at=? WHERE id=? AND version=? AND (last_poll_at IS NULL OR last_poll_at < ?)",
    [now, g.id, g.version, now - POLL_GAP_MS],
  );
  if (claim.rowsAffected !== 1) return g;

  if (!g.job_id) {
    // Crash or transient error between upload and create: re-send with the SAME key.
    if (g.person_image_id && g.fit_started_at && now - g.fit_started_at > RESUME_AFTER_MS) {
      try {
        await submit(g.id, g.idempotency_key!, g.person_image_id, garmentById(g.garment_id)!);
      } catch (e) {
        await onStartError(g.id, g.idempotency_key!, e);
      }
    }
    return byId(g.id);
  }

  try {
    const t = await client({ giftId: g.id }).tryons.retrieve(g.job_id);
    if (t.status === "success" && t.resultUrl) {
      const captioned = await burnCaption(await resultBytes(t.resultUrl));
      const garment = garmentById(g.garment_id)!;
      const alt = `AI-generated try-on preview of ${g.recipient_name} wearing the ${garment.title}. Fit, colour and drape may differ from the real garment.`;
      const done = await cas(g, "done", {
        result_jpeg: captioned,
        result_alt: alt,
        fit_seconds: Math.round((now - (g.fit_started_at ?? now)) / 100) / 10,
        expires_at: now + RESULT_TTL_MS,
        person_image_id: null,
      });
      return done ?? byId(g.id);
    }
    if (t.status === "failed") {
      return (
        (await cas(g, "rejected", {
          reject_code: "TRYON_FAILED",
          reject_reason: t.message || "That try-on did not finish. Try another photo.",
        })) ?? byId(g.id)
      );
    }
    if (g.fit_started_at && now - g.fit_started_at > REVIEW_AFTER_MS && !g.needs_review) {
      await run("UPDATE gifts SET needs_review=? WHERE id=?", ["Fitting pending over 5 minutes", g.id]);
    }
  } catch (e) {
    const { code, message } = errCode(e);
    if (!TRANSIENT.has(code)) await run("UPDATE gifts SET needs_review=? WHERE id=?", [`${code}: ${message}`.slice(0, 300), g.id]);
  }
  return byId(g.id);
}

export async function resultJpeg(g: Gift): Promise<Buffer | null> {
  if (g.state !== "done") return null;
  const r = await one<{ result_jpeg: ArrayBuffer | null }>("SELECT result_jpeg FROM gifts WHERE id=? AND state='done'", [g.id]);
  return r?.result_jpeg ? Buffer.from(r.result_jpeg) : null;
}

/** What each side may see. Neither view ever contains selfie bytes or a selfie URL. */
export function view(g: Gift, kind: "g" | "r") {
  const garment = garmentById(g.garment_id)!;
  const tok = kind === "g" ? g.giver_token : g.recipient_token;
  return {
    state: g.state,
    version: g.version,
    giverName: g.giver_name,
    recipientName: g.recipient_name,
    garment,
    attempt: g.attempt,
    consentAt: g.consent_at,
    fitStartedAt: g.fit_started_at,
    fitSeconds: g.fit_seconds,
    serverNow: Date.now(),
    expiresAt: g.expires_at,
    rejectCode: g.state === "rejected" ? g.reject_code : null,
    rejectReason: g.state === "rejected" ? (kind === "r" ? g.reject_reason : "The photo needs a retake.") : null,
    result: g.state === "done" ? { src: `/api/gifts/${kind}/${tok}/result?v=${g.version}`, alt: g.result_alt } : null,
    ...(kind === "g" ? { recipientPath: `/r/${g.recipient_token}` } : {}),
  };
}
