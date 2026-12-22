import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import type { InValue } from "@libsql/client";
import { all, db, one, run } from "./db";
import { client, errCode, garmentImageId, mayStart, mode, resultBytes, scrubUrls } from "./clothsy";
import { burnCaption } from "./caption";
import { COPY } from "./mode-copy";
import { garmentById, type Garment } from "./garments";

// Gift state machine. A gift is one recipient, one consent, one selfie and a
// shortlist of 1-3 garments. Each garment becomes one FITTING: one Clothsy try-on
// with its own Idempotency-Key. Gifts and fittings change state ONLY through a
// compare-and-set: an UPDATE guarded by `version = ? AND state = ?`. If two phones
// race, exactly one UPDATE matches and the other caller re-reads the new state.
//
//   gift:    created ──consent──▶ consented ──selfie──▶ fitting ──all fittings settled──▶ done ──pick──▶ done(+pick)
//              │                     │                    │  ▲         (>=1 done)               │
//              └──decline──▶ declined ◀────decline────────┤ rejected ◀──(all rejected)          │
//                                                         └──retake──┘                          │
//            any state ──link 7 d / result 24 h / erase──▶ expired ◀────────────────────────────┘
//   fitting: fitting ──success──▶ done | fitting ──422/failed/download error──▶ rejected

export type State = "created" | "consented" | "fitting" | "done" | "rejected" | "declined" | "expired";
export type FitState = "fitting" | "done" | "rejected";

export type Gift = {
  id: string;
  giver_token: string;
  recipient_token: string;
  giver_name: string;
  recipient_name: string;
  shortlist: string;
  state: State;
  version: number;
  attempt: number;
  consent_at: number | null;
  consent_adult: number | null;
  person_image_id: string | null;
  fit_started_at: number | null;
  reject_code: string | null;
  reject_reason: string | null;
  fit_seconds: number | null;
  pick: string | null;
  needs_review: string | null;
  created_at: number;
  expires_at: number;
};

export type Fitting = {
  id: string;
  gift_id: string;
  attempt: number;
  idx: number;
  garment_id: string;
  state: FitState;
  version: number;
  idempotency_key: string;
  job_id: string | null;
  started_at: number;
  last_poll_at: number | null;
  reject_code: string | null;
  reject_reason: string | null;
  result_alt: string | null;
  fit_seconds: number | null;
  needs_review: string | null;
};

const COLS =
  "id,giver_token,recipient_token,giver_name,recipient_name,shortlist,state,version,attempt,consent_at,consent_adult,person_image_id,fit_started_at,reject_code,reject_reason,fit_seconds,pick,needs_review,created_at,expires_at";
const FCOLS =
  "id,gift_id,attempt,idx,garment_id,state,version,idempotency_key,job_id,started_at,last_poll_at,reject_code,reject_reason,result_alt,fit_seconds,needs_review";

export const MAX_SHORTLIST = 3;
export const LINK_TTL_MS = 7 * 864e5; // an unopened gift link lives 7 days
export const RESULT_TTL_MS = 864e5; // a result lives 24 h, like Clothsy's resultUrl
const POLL_GAP_MS = 2500; // Clothsy: poll every 2-3 s, 30/min per try-on
const RESUME_AFTER_MS = 15_000; // a fitting with no job id this long after start is resumed
const REVIEW_AFTER_MS = 5 * 60_000;
// A selfie held by the mock lives at most 10 minutes: the limit plus one sweep stays under that.
const PHOTO_LIMIT_MS = 9 * 60_000;
const SWEEP_EVERY_MS = 30_000;

export class GiftError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

const token = () => randomBytes(18).toString("base64url");
const idsOf = (g: Gift) => JSON.parse(g.shortlist) as string[];
/** The gift's garments that are still in the catalogue. */
export const shortlistOf = (g: Gift): Garment[] => idsOf(g).map(garmentById).filter((x): x is Garment => !!x);

/**
 * A stored gift can hold a garment that has since left the catalogue. Such a gift is no longer
 * shown, fitted or picked from; this is the message for it (null: all pieces are there).
 * Never use it to refuse a delete: erase, decline and the clean-up work without the catalogue.
 */
export function unavailable(g: Gift): string | null {
  const ids = idsOf(g);
  if (ids.every(garmentById)) return null;
  return ids.length > 1 ? "One of these pieces is no longer available." : "This piece is no longer available.";
}
function mustBeAvailable(g: Gift) {
  const gone = unavailable(g);
  if (gone) throw new GiftError("GARMENT_UNAVAILABLE", gone, 410);
}

/** Repeat the sweep on a timer, one per process. Called at server start and by every sweep. */
export function startSweeper() {
  const p = globalThis as unknown as { giftfitSweeper?: ReturnType<typeof setInterval> };
  if (p.giftfitSweeper) return;
  p.giftfitSweeper = setInterval(() => void sweep(), SWEEP_EVERY_MS);
  p.giftfitSweeper.unref?.();
  void sweep();
}

/**
 * Clean up gifts nobody reopens. Every gift lookup and every new gift runs this first, and a
 * timer repeats it while the server is up. Two jobs: a gift past its expiry is closed (results
 * wiped), and a fitting whose photo the mock has held too long is stopped, which deletes the
 * photo. In live mode the mock holds nothing, so a live fitting is never cut short here.
 */
async function sweep(): Promise<void> {
  startSweeper();
  try {
    const now = Date.now();
    const old = now - PHOTO_LIMIT_MS;
    const due = await all<{ id: string }>(
      "SELECT id FROM gifts WHERE state <> 'expired' AND expires_at < ? UNION SELECT gift_id AS id FROM mock_uploads WHERE kind='person' AND created_at < ? LIMIT 50",
      [now, old],
    );
    if (!due.length) return;
    // Photos first and on their own: no photo outlives the limit, whatever happens below.
    await run("DELETE FROM mock_uploads WHERE kind='person' AND created_at < ?", [old]);
    for (const { id } of due) {
      const g = await byId(id);
      if (now > g.expires_at) await closeGift(g, "expired", { person_image_id: null });
      else await stopFitting(g);
    }
  } catch (e) {
    console.error("sweep failed, will retry", e);
  }
}

/** End a fitting early: open pieces are rejected, then the normal settle path runs, which deletes the photo. */
async function stopFitting(g: Gift, code = "FITTING_TIMED_OUT", reason = "This fitting was left unfinished, so your photo was deleted."): Promise<Gift> {
  if (g.state !== "fitting") return g;
  for (const f of await fittingsOf(g)) {
    if (f.state !== "fitting") continue;
    await fcas(f, "rejected", {
      reject_code: code,
      reject_reason: reason,
    });
  }
  return settle(await byId(g.id));
}

export async function createGift(giverName: string, recipientName: string, garmentIds: string[]) {
  await sweep();
  const ids = [...new Set(garmentIds.map(String))];
  if (ids.length < 1 || ids.length > MAX_SHORTLIST)
    throw new GiftError("SHORTLIST_SIZE", `Pick 1 to ${MAX_SHORTLIST} garments.`);
  if (ids.some((id) => !garmentById(id))) throw new GiftError("UNKNOWN_GARMENT", "Pick from the garments shown.");
  const clean = (s: string, max: number) => s.replace(/[<>\n\r]/g, "").trim().slice(0, max);
  const rn = clean(recipientName, 40);
  const gn = clean(giverName, 40) || "Someone";
  if (!rn) throw new GiftError("NAME_REQUIRED", "Add the recipient's first name.");
  const now = Date.now();
  const gift = { id: randomUUID(), giver: token(), recipient: token() };
  await run(
    "INSERT INTO gifts(id,giver_token,recipient_token,giver_name,recipient_name,shortlist,state,version,created_at,updated_at,expires_at) VALUES(?,?,?,?,?,?,'created',0,?,?,?)",
    [gift.id, gift.giver, gift.recipient, gn, rn, JSON.stringify(ids), now, now, now + LINK_TTL_MS],
  );
  return gift;
}

export async function byToken(kind: "g" | "r", t: string): Promise<Gift | null> {
  await sweep();
  if (!/^[\w-]{10,64}$/.test(t)) return null;
  const col = kind === "g" ? "giver_token" : "recipient_token";
  return one<Gift>(`SELECT ${COLS} FROM gifts WHERE ${col}=?`, [t]);
}

/** Either token (giver or recipient) -> gift. Used to scope the request log to one gift. */
export async function byAnyToken(t: string): Promise<Gift | null> {
  await sweep();
  if (!/^[\w-]{10,64}$/.test(t)) return null;
  return one<Gift>(`SELECT ${COLS} FROM gifts WHERE giver_token=? OR recipient_token=?`, [t, t]);
}

async function byId(id: string): Promise<Gift> {
  return (await one<Gift>(`SELECT ${COLS} FROM gifts WHERE id=?`, [id]))!;
}
async function fById(id: string): Promise<Fitting> {
  return (await one<Fitting>(`SELECT ${FCOLS} FROM fittings WHERE id=?`, [id]))!;
}
/** Fittings of the gift's current attempt (a retake starts a new attempt). */
export async function fittingsOf(g: Gift): Promise<Fitting[]> {
  return all<Fitting>(`SELECT ${FCOLS} FROM fittings WHERE gift_id=? AND attempt=? ORDER BY idx`, [g.id, g.attempt]);
}

function setClause(patch: Record<string, InValue>) {
  const keys = Object.keys(patch);
  return { sets: ["state=?", "version=version+1", ...keys.map((k) => `${k}=?`)], vals: keys.map((k) => patch[k]) };
}

/** Gift compare-and-set. Returns the updated gift, or null if someone else moved first. */
export async function cas(g: Gift, to: State, patch: Record<string, InValue> = {}): Promise<Gift | null> {
  const { sets, vals } = setClause({ ...patch, updated_at: Date.now() });
  const r = await run(`UPDATE gifts SET ${sets.join(",")} WHERE id=? AND version=? AND state=?`, [to, ...vals, g.id, g.version, g.state]);
  return r.rowsAffected === 1 ? byId(g.id) : null;
}
/** Fitting compare-and-set: the same rule, one row per garment. */
async function fcas(f: Fitting, to: FitState, patch: Record<string, InValue> = {}): Promise<boolean> {
  const { sets, vals } = setClause(patch);
  // Gate: a fitting may only move while its gift is still fitting. A late result after
  // erase/expiry/decline finds no matching row and writes nothing (test T2g).
  const r = await run(
    `UPDATE fittings SET ${sets.join(",")} WHERE id=? AND version=? AND state=? AND EXISTS(SELECT 1 FROM gifts WHERE id=fittings.gift_id AND state='fitting')`,
    [to, ...vals, f.id, f.version, f.state],
  );
  return r.rowsAffected === 1;
}

/**
 * Close a gift (expired or declined) in ONE write transaction: the gift CAS, then, only if
 * that CAS won (checked inside SQL against the new version), every open fitting is rejected
 * and every stored result is wiped. Returns the closed gift, or null if someone moved first.
 */
async function closeGift(g: Gift, to: "expired" | "declined", patch: Record<string, InValue> = {}): Promise<Gift | null> {
  const now = Date.now();
  const { sets, vals } = setClause({ ...patch, updated_at: now });
  const won = "EXISTS(SELECT 1 FROM gifts WHERE id=? AND state=? AND version=?)";
  const wonArgs: InValue[] = [g.id, to, g.version + 1];
  const c = await db();
  const rs = await c.batch(
    [
      { sql: `UPDATE gifts SET ${sets.join(",")} WHERE id=? AND version=? AND state=?`, args: [to, ...vals, g.id, g.version, g.state] },
      {
        sql: `UPDATE fittings SET state='rejected', version=version+1, reject_code='GIFT_CLOSED', reject_reason='The gift was closed before this try-on finished.' WHERE gift_id=? AND state='fitting' AND ${won}`,
        args: [g.id, ...wonArgs],
      },
      { sql: `UPDATE fittings SET result_jpeg=NULL, result_alt=NULL WHERE gift_id=? AND ${won}`, args: [g.id, ...wonArgs] },
    ],
    "write",
  );
  return rs[0].rowsAffected === 1 ? byId(g.id) : null;
}

export async function consent(t: string, body: { consent?: unknown; adult?: unknown }, device: string) {
  const g = await byToken("r", t);
  if (!g) throw new GiftError("NOT_FOUND", "This gift link is not valid.", 404);
  const cur = await advance(g);
  if (cur.state === "expired") throw new GiftError("EXPIRED", "This fitting has expired.", 410);
  mustBeAvailable(cur);
  if (body.consent !== true || body.adult !== true)
    throw new GiftError("CONSENT_REQUIRED", "Both the 18+ statement and consent are needed before any photo is used.", 403);
  if (cur.state !== "created") return { gift: cur, already: true };
  const next = await cas(cur, "consented", { consent_at: Date.now(), consent_adult: 1, consent_device: device.slice(0, 80) });
  return { gift: next ?? (await byId(g.id)), already: !next };
}

/** "No thanks", or consent withdrawn: works in every open state, also while fitting or with results stored. */
export async function decline(t: string) {
  return closeByRecipient(t, "declined", { person_image_id: null });
}

/** "Delete my results now". */
export async function erase(t: string) {
  return closeByRecipient(t, "expired", { person_image_id: null, needs_review: null, reject_code: "ERASED" });
}

// Nothing here may depend on the catalogue: a valid recipient link can always delete.
async function closeByRecipient(t: string, to: "expired" | "declined", patch: Record<string, InValue>): Promise<Gift> {
  const g = await byToken("r", t);
  if (!g) throw new GiftError("NOT_FOUND", "This gift link is not valid.", 404);
  // Retry the CAS if a poll moved the gift between our read and our write.
  for (let cur = g, i = 0; i < 5; cur = await byId(g.id), i++) {
    if (cur.state === "expired" || cur.state === to) return cur;
    const next = await closeGift(cur, to, patch);
    if (next) return next;
  }
  throw new GiftError("BUSY", "That did not go through. Please tap again.", 409);
}

/** Recipient taps a favourite (index of a finished fitting) or "none". Giver sees it. */
export async function pick(t: string, choice: unknown) {
  const g0 = await byToken("r", t);
  if (!g0) throw new GiftError("NOT_FOUND", "This gift link is not valid.", 404);
  const g = await advance(g0);
  if (g.state === "expired") throw new GiftError("EXPIRED", "This fitting has expired.", 410);
  mustBeAvailable(g);
  if (g.state !== "done") throw new GiftError("NOT_READY", "The try-ons are not ready yet.", 409);
  let value: string;
  if (choice === "none") value = "none";
  else {
    const fs = await fittingsOf(g);
    const f = fs.find((x) => x.idx === Number(choice) && x.state === "done");
    if (!f) throw new GiftError("BAD_PICK", "Pick one of the finished try-ons.", 400);
    value = String(f.idx);
  }
  return (await cas(g, "done", { pick: value })) ?? byId(g.id);
}

/** Recipient sends the selfie. Consent is checked here, before any Clothsy call. */
export async function startFit(t: string, photo: Uint8Array, contentType: string) {
  const g = await byToken("r", t);
  if (!g) throw new GiftError("NOT_FOUND", "This gift link is not valid.", 404);
  const cur = await advance(g);
  if (cur.state === "expired") throw new GiftError("EXPIRED", "This fitting has expired.", 410);
  mustBeAvailable(cur);
  if (!cur.consent_at || cur.consent_adult !== 1)
    throw new GiftError("CONSENT_REQUIRED", "Consent and the 18+ statement come first. No photo was sent.", 403);
  if (cur.state !== "consented" && cur.state !== "rejected")
    throw new GiftError("ALREADY_FITTING", "This gift is already being tried on.", 409);
  if (!/^image\/(jpeg|png)$/.test(contentType)) throw new GiftError("UNSUPPORTED_IMAGE", "Use a JPEG or PNG photo.", 400);
  if (photo.byteLength > 4 * 1024 * 1024) throw new GiftError("IMAGE_TOO_LARGE", "Photo is over 4 MB.", 413);

  const attempt = cur.attempt + 1;
  const now = Date.now();
  const gift = await cas(cur, "fitting", {
    attempt,
    fit_started_at: now,
    person_image_id: null,
    reject_code: null,
    reject_reason: null,
    pick: null,
  });
  if (!gift) throw new GiftError("ALREADY_FITTING", "This gift is already being tried on.", 409);

  // One fitting per shortlisted garment, each with its own Idempotency-Key.
  const garments = shortlistOf(gift);
  for (const [idx, gm] of garments.entries()) {
    await run(
      "INSERT INTO fittings(id,gift_id,attempt,idx,garment_id,state,version,idempotency_key,started_at) VALUES(?,?,?,?,?,'fitting',0,?,?)",
      [`${gift.id}-a${attempt}-g${idx}`, gift.id, attempt, idx, gm.id, `gf-${gift.id}-a${attempt}-g${idx}`, now],
    );
  }
  const fs = await fittingsOf(gift);

  let personId: string;
  try {
    // The selfie goes to the try-on service once; the gift row keeps only the opaque img_ id
    // until the fittings finish, and every garment reuses it (uploads are free). In mock mode
    // the "service" is our own stand-in, which holds the photo while the gift is fitting.
    const up = await client({ giftId: gift.id, attempt }).images.upload(photo, {
      contentType: contentType as "image/jpeg" | "image/png",
      filename: contentType === "image/png" ? "me.png" : "me.jpg",
    });
    personId = up.id;
    const kept = await run("UPDATE gifts SET person_image_id=? WHERE id=? AND attempt=? AND state='fitting'", [personId, gift.id, attempt]);
    // Declined, erased or expired during the upload: keep nothing and start nothing. Clothsy's API
    // has no call to delete an upload, so its copy stays unused until its own automatic deletion.
    if (kept.rowsAffected !== 1) return byId(gift.id);
  } catch (e) {
    for (const f of fs) await onStartError(f.id, e, false);
    return advance(await byId(gift.id));
  }
  // All garments start in parallel. Each create carries its own key, so the SDK's
  // RATE_LIMITED retries (Retry-After honoured) can never double-start or double-charge.
  await Promise.all(fs.map((f) => submit(f, personId).catch((e) => onStartError(f.id, e, true))));
  return advance(await byId(gift.id));
}

async function submit(f: Fitting, personImageId: string) {
  const garment = garmentById(f.garment_id)!;
  const garmentId = await garmentImageId(garment, { giftId: f.gift_id });
  // The garment upload can be slow, and the gift may have closed meanwhile. The same check runs
  // again before every HTTP attempt (giftClosed in clothsy.ts), so a retry cannot slip past it.
  if (!(await mayStart(f.idempotency_key))) return;
  const job = await client({ giftId: f.gift_id }).tryons.create({
    person: { imageId: personImageId },
    garment: { imageId: garmentId },
    title: garment.title,
    consent: true,
    idempotencyKey: f.idempotency_key,
  });
  await run(
    "UPDATE fittings SET job_id=?, last_poll_at=? WHERE id=? AND state='fitting' AND EXISTS(SELECT 1 FROM gifts WHERE id=fittings.gift_id AND state='fitting')",
    [job.id, Date.now(), f.id],
  );
}

const RETAKE = new Set(["PERSON_PHOTO_REJECTED", "IMAGE_REJECTED", "UNSUPPORTED_IMAGE", "IMAGE_TOO_LARGE", "INVALID_IMAGE_ID"]);
const TRANSIENT = new Set(["RATE_LIMITED", "INTERNAL_ERROR", "START_FAILED", "UNAVAILABLE", "CONNECTION_ERROR", "TIMEOUT"]);

async function onStartError(fid: string, e: unknown, canResume: boolean) {
  const { code, message } = errCode(e);
  if (code === "GIFT_CLOSED") return; // nothing was sent; the close settles the fittings
  const f = await fById(fid);
  if (f.state !== "fitting") return;
  if (TRANSIENT.has(code) && canResume) return; // advance() resumes later with the SAME key
  const reason = RETAKE.has(code)
    ? message
    : code === "GARMENT_REJECTED"
      ? "This garment can't be tried on virtually."
      : "This try-on could not start.";
  await fcas(f, "rejected", {
    reject_code: code,
    reject_reason: reason,
    needs_review: RETAKE.has(code) || code === "GARMENT_REJECTED" ? null : `${code}: ${message}`.slice(0, 300),
  });
}

/** Lazy, serverless-friendly progress: every status read may move the gift on. */
export async function advance(g: Gift): Promise<Gift> {
  const now = Date.now();
  if (g.state !== "expired" && now > g.expires_at) {
    const next = await closeGift(g, "expired", { person_image_id: null });
    return next ?? advance(await byId(g.id));
  }
  if (g.state !== "fitting") return g;
  // Nothing of this gift can be shown any more, so do not keep the photo for it.
  const gone = unavailable(g);
  if (gone) return stopFitting(g, "GARMENT_UNAVAILABLE", gone);
  const open = (await fittingsOf(g)).filter((f) => f.state === "fitting");
  await Promise.all(open.map((f) => advanceFitting(g, f, now)));
  return settle(await byId(g.id));
}

async function advanceFitting(g: Gift, f: Fitting, now: number) {
  // Claim the right to call Clothsy for this fitting (at most one caller per 2.5 s).
  const claim = await run(
    "UPDATE fittings SET last_poll_at=? WHERE id=? AND state='fitting' AND (last_poll_at IS NULL OR last_poll_at < ?)",
    [now, f.id, now - POLL_GAP_MS],
  );
  if (claim.rowsAffected !== 1) return;
  f = await fById(f.id);

  if (!f.job_id) {
    // Crash or transient error between upload and create: re-send with the SAME key.
    if (g.person_image_id && now - f.started_at > RESUME_AFTER_MS) {
      try {
        await submit(f, g.person_image_id);
      } catch (e) {
        await onStartError(f.id, e, true);
      }
    }
    return;
  }

  try {
    const t = await client({ giftId: g.id }).tryons.retrieve(f.job_id);
    if (t.status === "success" && t.resultUrl) {
      let captioned: Buffer;
      try {
        captioned = await burnCaption(await resultBytes(t.resultUrl, { giftId: g.id }), mode());
      } catch (e) {
        // resultUrl gone (404/expired) or unreadable: never leave the fitting stuck.
        await fcas(f, "rejected", {
          reject_code: "RESULT_DOWNLOAD_FAILED",
          reject_reason: "The finished picture could not be fetched. Please send the photo again.",
          needs_review: `RESULT_DOWNLOAD_FAILED: ${scrubUrls(e instanceof Error ? e.message : String(e))}`.slice(0, 300),
        });
        return;
      }
      const garment = garmentById(f.garment_id)!;
      await fcas(f, "done", {
        result_jpeg: captioned,
        result_alt: COPY[mode()].alt(g.recipient_name, garment.title),
        fit_seconds: Math.round((now - f.started_at) / 100) / 10,
      });
      return;
    }
    if (t.status === "failed") {
      await fcas(f, "rejected", {
        reject_code: "TRYON_FAILED",
        reject_reason: t.message || "That try-on did not finish. Try another photo.",
      });
      return;
    }
    if (now - f.started_at > REVIEW_AFTER_MS && !f.needs_review) {
      await run("UPDATE fittings SET needs_review=? WHERE id=?", ["Fitting pending over 5 minutes", f.id]);
      await run("UPDATE gifts SET needs_review=? WHERE id=? AND state='fitting'", ["Fitting pending over 5 minutes", g.id]);
    }
  } catch (e) {
    const { code, message } = errCode(e);
    if (!TRANSIENT.has(code)) {
      await run("UPDATE fittings SET needs_review=? WHERE id=?", [`${code}: ${message}`.slice(0, 300), f.id]);
      await run("UPDATE gifts SET needs_review=? WHERE id=? AND state='fitting'", [`${code}: ${message}`.slice(0, 300), g.id]);
    }
  }
}

/** When every fitting has settled: >=1 done -> gift done; all rejected -> gift rejected (retake). */
async function settle(g: Gift): Promise<Gift> {
  if (g.state !== "fitting") return g;
  const fs = await fittingsOf(g);
  if (!fs.length || fs.some((f) => f.state === "fitting")) return g;
  const done = fs.filter((f) => f.state === "done");
  const review = fs.map((f) => f.needs_review).find(Boolean) ?? g.needs_review;
  const now = Date.now();
  if (done.length) {
    return (
      (await cas(g, "done", {
        expires_at: now + RESULT_TTL_MS,
        person_image_id: null,
        fit_seconds: Math.max(...done.map((f) => Number(f.fit_seconds ?? 0))),
        needs_review: review,
      })) ?? byId(g.id)
    );
  }
  const first = fs.find((f) => RETAKE.has(f.reject_code ?? "")) ?? fs[0];
  return (
    (await cas(g, "rejected", {
      reject_code: first.reject_code,
      reject_reason: first.reject_reason,
      person_image_id: null,
      needs_review: review,
    })) ?? byId(g.id)
  );
}

export async function resultJpeg(g: Gift, idx: number): Promise<Buffer | null> {
  if (g.state !== "done" || unavailable(g)) return null;
  const r = await one<{ result_jpeg: ArrayBuffer | null }>(
    "SELECT result_jpeg FROM fittings WHERE gift_id=? AND attempt=? AND idx=? AND state='done'",
    [g.id, g.attempt, idx],
  );
  return r?.result_jpeg ? Buffer.from(r.result_jpeg) : null;
}

/** What each side may see. Neither view ever contains selfie bytes, a selfie URL or an image id. */
export async function view(g: Gift, kind: "g" | "r") {
  const tok = kind === "g" ? g.giver_token : g.recipient_token;
  const closed = g.state === "expired" || g.state === "declined";
  const gone = closed ? null : unavailable(g); // a closed gift has its own message
  const shortlist = shortlistOf(g);
  const fs = closed || gone ? [] : await fittingsOf(g);
  return {
    mode: mode(), // the photo wording on screen depends on who really holds the photo
    state: g.state,
    version: g.version,
    giverName: g.giver_name,
    recipientName: g.recipient_name,
    shortlist,
    unavailable: gone,
    attempt: g.attempt,
    consentAt: g.consent_at,
    fitStartedAt: g.fit_started_at,
    fitSeconds: g.fit_seconds,
    serverNow: Date.now(),
    expiresAt: g.expires_at,
    erased: g.state === "expired" && g.reject_code === "ERASED", // deleted by the recipient, not timed out
    rejectCode: g.state === "rejected" ? g.reject_code : null,
    rejectReason: g.state === "rejected" ? (kind === "r" ? g.reject_reason : "The photo needs a retake.") : null,
    pick: g.pick === null ? null : g.pick === "none" ? "none" : Number(g.pick),
    fittings: fs.map((f) => ({
      idx: f.idx,
      garment: garmentById(f.garment_id)!,
      state: f.state,
      fitSeconds: f.fit_seconds,
      result:
        g.state === "done" && f.state === "done"
          ? { src: `/api/gifts/${kind}/${tok}/result?f=${f.idx}&v=${f.version}`, alt: f.result_alt ?? "" }
          : null,
      rejectReason: f.state === "rejected" ? (kind === "r" ? f.reject_reason : "This piece could not be tried on.") : null,
    })),
    ...(kind === "g" ? { recipientPath: `/r/${g.recipient_token}` } : {}),
  };
}
