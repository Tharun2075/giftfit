import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import type { InValue } from "@libsql/client";
import { all, db, one, run } from "./db";
import { client, errCode, garmentImageId, mayStart, mode, resultBytes, scrubUrls, type Mode as ServiceMode } from "./clothsy";
import { now as clock } from "./clock";
import { endStart, giftNeverStarted, liveOff, neverStarted, releaseStart, reserveStarts, setLiveOff, settleMs, setLiveOn, sweepLive, type OffReason } from "./live";
import { burnCaption } from "./caption";
import { COPY, type Mode } from "./mode-copy";
import { DEMO } from "./demo";
import { recordedPicture, recordedPiece } from "./recorded";
import { garmentById, offered, type Garment } from "./garments";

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
//   live only: consented/fitting ──service gone──▶ rejected (LIVE_DOWN | LIVE_USED_UP)
//              ──"Try again"──▶ consented | ──"See sample pictures instead"──▶ created, now a mock gift
//   recorded (/demo only): the same states, but each fitting is done by the clock alone (replay()). No service is ever called.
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
  /** Who makes this gift's pictures. Set when the gift is made; live can become mock only before a yes to that mode.
   *  recorded is set by createRecordedGift alone, and never changes. */
  mode: Mode;
  /** Why a gift on a live server is a mock one. */
  mode_note: OffReason | null;
  /** When a selfie of this gift first left for the real Clothsy AI. */
  live_photo_at: number | null;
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
  /** 1: held back on our side until a start is free (12 a minute). */
  waiting: number;
  /** The garment upload used by the first start, so a retry with the same key sends the same body. */
  garment_image_id: string | null;
};

const COLS =
  "id,giver_token,recipient_token,giver_name,recipient_name,shortlist,state,version,attempt,consent_at,consent_adult,person_image_id,fit_started_at,reject_code,reject_reason,fit_seconds,pick,needs_review,created_at,expires_at,mode,mode_note,live_photo_at";
const FCOLS =
  "id,gift_id,attempt,idx,garment_id,state,version,idempotency_key,job_id,started_at,last_poll_at,reject_code,reject_reason,result_alt,fit_seconds,needs_review,waiting,garment_image_id";

export const MAX_SHORTLIST = 3;
export const LINK_TTL_MS = 7 * 864e5; // an unopened gift link lives 7 days
export const RESULT_TTL_MS = 864e5; // a result lives 24 h, like Clothsy's resultUrl
const POLL_GAP_MS = 2500; // Clothsy: poll every 2-3 s, 30/min per try-on
const RESUME_AFTER_MS = 15_000; // a fitting with no job id this long after start is resumed
const REVIEW_AFTER_MS = 5 * 60_000;
// Live only: when to stop waiting for a start that keeps failing, for a free place, and for a result.
const START_LIMIT_MS = 2 * 60_000;
const PLACE_LIMIT_MS = 10 * 60_000;
const RESULT_LIMIT_MS = 15 * 60_000;
// Both modes: a selfie still not uploaded after this was cut off. Longer than the SDK's three tries of 30 s.
const UPLOAD_LIMIT_MS = 3 * 60_000;
// A selfie held by the mock lives at most 10 minutes: the limit plus one sweep stays under that.
const PHOTO_LIMIT_MS = 9 * 60_000;
const SWEEP_EVERY_MS = 30_000;

const UPLOAD_LOST = "The upload was cut off. Please send your photo again.";

export class GiftError extends Error {
  constructor(public code: string, message: string, public status = 400, public waitMs?: number) {
    super(message);
  }
}

const token = () => randomBytes(18).toString("base64url");
/** The service that makes this gift's pictures. A recorded gift has none, so no client can be built for it. */
function serviceOf(g: Gift): ServiceMode {
  if (g.mode === "recorded") throw new Error("a recorded gift calls no service");
  return g.mode;
}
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
    await sweepLive();
    const now = clock();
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

export async function createGift(giverName: string, recipientName: string, garmentIds: string[], visitor: string) {
  await sweep();
  const ids = [...new Set(garmentIds.map(String))];
  if (ids.length < 1 || ids.length > MAX_SHORTLIST)
    throw new GiftError("SHORTLIST_SIZE", `Pick 1 to ${MAX_SHORTLIST} garments.`);
  if (ids.some((id) => !garmentById(id))) throw new GiftError("UNKNOWN_GARMENT", "Pick from the garments shown.");
  const clean = (s: string, max: number) => s.replace(/[<>\n\r]/g, "").trim().slice(0, max);
  const rn = clean(recipientName, 40);
  const gn = clean(giverName, 40) || "Someone";
  if (!rn) throw new GiftError("NAME_REQUIRED", "Add the recipient's first name.");
  const off = mode() === "live" ? await liveOff(ids.length, visitor) : null;
  const m: ServiceMode = mode() === "live" && !off ? "live" : "mock";
  if (!allOffered(ids, m)) throw new GiftError("GARMENT_NOT_LIVE", "One of these pieces is not offered for live try-ons. Pick another one.");
  return insertGift(gn, rn, ids, m, off);
}

/** The gift /demo plays: always the same people and pieces, so it asks no service and counts toward no limit. */
export async function createRecordedGift(asked: { garmentIds?: unknown; recipientName?: unknown; giverName?: unknown }) {
  await sweep();
  const { garmentIds, recipientName, giverName } = asked;
  if (JSON.stringify({ garmentIds, recipientName, giverName }) !== JSON.stringify(DEMO))
    throw new GiftError("RECORDED_DEMO_ONLY", "Only the demo's own gift can be replayed.", 400);
  return insertGift(DEMO.giverName, DEMO.recipientName, DEMO.garmentIds, "recorded", null);
}

async function insertGift(gn: string, rn: string, ids: string[], m: Mode, off: OffReason | null) {
  const now = clock();
  const gift = { id: randomUUID(), giver: token(), recipient: token(), mode: m, note: off };
  await run(
    "INSERT INTO gifts(id,giver_token,recipient_token,giver_name,recipient_name,shortlist,state,version,created_at,updated_at,expires_at,mode,mode_note) VALUES(?,?,?,?,?,?,'created',0,?,?,?,?,?)",
    [gift.id, gift.giver, gift.recipient, gn, rn, JSON.stringify(ids), now, now, now + LINK_TTL_MS, m, off],
  );
  return gift;
}

const allOffered = (ids: string[], m: ServiceMode) => ids.every((id) => offered(m).some((x) => x.id === id));
const LIVE_OFF = { down: "LIVE_DOWN", used_up: "LIVE_USED_UP" } as const;
const offReason = (g: Gift): OffReason | null =>
  g.state !== "rejected" ? null : g.reject_code === LIVE_OFF.down ? "down" : g.reject_code === LIVE_OFF.used_up ? "used_up" : null;
const TO_SAMPLES = { mode: "mock", consent_at: null, consent_adult: null, consent_device: null, person_image_id: null, fit_started_at: null, reject_code: null, reject_reason: null, pick: null };

/**
 * For the recipient's page: a live gift while live is off. Before any yes it becomes a sample gift, so
 * the sample text is what they read. After a yes it never changes by itself: the page says what is wrong.
 * visitor: only at the yes. Anybody may open the link, and their own limit must not change the gift.
 */
export async function checkLive(g: Gift, visitor?: string): Promise<Gift> {
  if (g.mode !== "live" || (g.state !== "created" && g.state !== "consented") || unavailable(g)) return g;
  if (g.state === "created" && !allOffered(idsOf(g), "live")) return (await cas(g, "created", { ...TO_SAMPLES, mode_note: null })) ?? byId(g.id);
  const off = await liveOff(idsOf(g).length, visitor);
  if (!off) return g;
  const next = g.state === "created" ? await cas(g, "created", { ...TO_SAMPLES, mode_note: off }) : await cas(g, "rejected", { reject_code: LIVE_OFF[off], reject_reason: null });
  return next ?? byId(g.id);
}

/** The two ways on after the live service failed a gift that had its yes. */
export async function afterLiveFailed(t: string, choice: "retry" | "samples", visitor: string): Promise<Gift> {
  const g0 = await byToken("r", t);
  if (!g0) throw new GiftError("NOT_FOUND", "This gift link is not valid.", 404);
  const g = await advance(g0);
  if (g.state === "expired") throw new GiftError("EXPIRED", "This fitting has expired.", 410);
  mustBeAvailable(g);
  const why = offReason(g);
  if (g.mode !== "live" || !why) return g; // a second tap: show where the gift is now
  if (choice === "samples") return (await cas(g, "created", { ...TO_SAMPLES, mode_note: why })) ?? byId(g.id);
  const off = await liveOff(idsOf(g).length, visitor, true);
  if (off) {
    await cas(g, "rejected", { reject_code: LIVE_OFF[off] });
    throw new GiftError("STILL_OFF", "It still does not work. You can try again later.", 409); // not 503: the page takes that for a server waking up and asks again by itself
  }
  await setLiveOn();
  return (await cas(g, "consented", { reject_code: null, reject_reason: null })) ?? byId(g.id);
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
  const { sets, vals } = setClause({ ...patch, updated_at: clock() });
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
  const now = clock();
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

export async function consent(t: string, body: { consent?: unknown; adult?: unknown; mode?: unknown }, device: string, visitor: string) {
  const g = await byToken("r", t);
  if (!g) throw new GiftError("NOT_FOUND", "This gift link is not valid.", 404);
  const cur = await checkLive(await advance(g), visitor);
  if (cur.state === "expired") throw new GiftError("EXPIRED", "This fitting has expired.", 410);
  mustBeAvailable(cur);
  // A yes counts only for the text that was read. The page sends which one that was.
  if ((body.mode ?? "mock") !== cur.mode)
    throw new GiftError("MODE_CHANGED", "How the pictures are made has changed since you opened this page. Please read the new text first.", 409);
  if (body.consent !== true || body.adult !== true)
    throw new GiftError("CONSENT_REQUIRED", "Both the 18+ statement and consent are needed before any photo is used.", 403);
  if (cur.state !== "created") return { gift: cur, already: true };
  const next = await cas(cur, "consented", { consent_at: clock(), consent_adult: 1, consent_device: device.slice(0, 80) });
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
  if (g.state !== "done") throw new GiftError("NOT_READY", COPY[g.mode].notReady, 409);
  let value: string;
  if (choice === "none") value = "none";
  else {
    const fs = await fittingsOf(g);
    const f = fs.find((x) => x.idx === Number(choice) && x.state === "done");
    if (!f) throw new GiftError("BAD_PICK", COPY[g.mode].badPick, 400);
    value = String(f.idx);
  }
  return (await cas(g, "done", { pick: value })) ?? byId(g.id);
}

/** May a fitting start now? Consent is checked here, before anything is sent or replayed. */
async function readyToFit(t: string): Promise<Gift> {
  const g = await byToken("r", t);
  if (!g) throw new GiftError("NOT_FOUND", "This gift link is not valid.", 404);
  const cur = await advance(g);
  if (cur.state === "expired") throw new GiftError("EXPIRED", "This fitting has expired.", 410);
  mustBeAvailable(cur);
  if (!cur.consent_at || cur.consent_adult !== 1)
    throw new GiftError("CONSENT_REQUIRED", "Consent and the 18+ statement come first. No photo was sent.", 403);
  if (cur.state !== "consented" && cur.state !== "rejected")
    throw new GiftError("ALREADY_FITTING", COPY[cur.mode].busy, 409);
  return cur;
}

/** /demo's recorded gift: "Send this selfie" starts the replay. It takes no photo. */
export async function startReplay(t: string): Promise<Gift> {
  const cur = await readyToFit(t);
  const gift = await cas(cur, "fitting", { attempt: cur.attempt + 1, fit_started_at: clock(), reject_code: null, reject_reason: null, pick: null });
  if (!gift) throw new GiftError("ALREADY_FITTING", COPY[cur.mode].busy, 409);
  return advance(gift);
}

/** Recipient sends the selfie. */
export async function startFit(t: string, photo: Uint8Array, contentType: string, visitor: string) {
  const cur = await readyToFit(t);
  const service = serviceOf(cur);
  if (!/^image\/(jpeg|png)$/.test(contentType)) throw new GiftError("UNSUPPORTED_IMAGE", "Use a JPEG or PNG photo.", 400);
  if (photo.byteLength > 4 * 1024 * 1024) throw new GiftError("IMAGE_TOO_LARGE", "Photo is over 4 MB.", 413);

  // Just after a restart with an empty disk: nothing is sent yet, the gift stays as it is and the page sends the photo again by itself.
  const wait = cur.mode === "live" ? await settleMs() : 0;
  if (wait > 0) throw new GiftError("JUST_STARTED", "Giftfit has just started up. Your photo has not been sent to Clothsy AI yet.", 409, wait);

  const attempt = cur.attempt + 1;
  const now = clock();
  const gift = await cas(cur, "fitting", {
    attempt,
    fit_started_at: now,
    person_image_id: null,
    reject_code: null,
    reject_reason: null,
    pick: null,
  });
  if (!gift) throw new GiftError("ALREADY_FITTING", COPY[cur.mode].busy, 409);

  // One fitting per shortlisted garment, each with its own Idempotency-Key.
  const garments = shortlistOf(gift);
  const live = gift.mode === "live";
  if (live) {
    // All places for this gift, or none: then no photo leaves and nothing is started.
    const off = (await liveOff(garments.length, visitor)) ?? ((await reserveStarts(garments.map((_, idx) => `gf-${gift.id}-a${attempt}-g${idx}`), visitor)) ? null : "used_up");
    if (off) return (await cas(gift, "rejected", { attempt: cur.attempt, fit_started_at: null, reject_code: LIVE_OFF[off], reject_reason: null })) ?? byId(gift.id);
  }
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
    if (live) await run("UPDATE gifts SET live_photo_at=COALESCE(live_photo_at,?) WHERE id=?", [clock(), gift.id]);
    const up = await client({ mode: service, giftId: gift.id, attempt }).images.upload(photo, {
      contentType: contentType as "image/jpeg" | "image/png",
      filename: contentType === "image/png" ? "me.png" : "me.jpg",
    });
    personId = up.id;
    const kept = await run("UPDATE gifts SET person_image_id=? WHERE id=? AND attempt=? AND state='fitting'", [personId, gift.id, attempt]);
    // Declined, erased or expired during the upload: keep nothing and start nothing. Clothsy's API
    // has no call to delete an upload, so its copy stays unused until its own automatic deletion.
    if (kept.rowsAffected !== 1) {
      if (live) for (const f of fs) await releaseStart(f.idempotency_key);
      return byId(gift.id);
    }
  } catch (e) {
    for (const f of fs) await onStartError(gift, f.id, e, false);
    return advance(await byId(gift.id));
  }
  // All garments start in parallel. Each create carries its own key, so the SDK's
  // RATE_LIMITED retries (Retry-After honoured) can never double-start or double-charge.
  const errors = await Promise.all(fs.map((f) => submit(gift, f, personId).then(() => null, (e: unknown) => e)));
  // Every piece refused by the service itself, after the SDK's own retries: waiting will not help.
  const refused = live && errors.every((e) => e !== null && SERVICE_REFUSED.has(errCode(e).code));
  await Promise.all(errors.map((e, i) => (e === null ? null : onStartError(gift, fs[i].id, e, !refused))));
  return advance(await byId(gift.id));
}

// Starts on their way right now in this process. An SDK retry can wait longer than RESUME_AFTER_MS.
const starting = ((globalThis as unknown as { giftfitStarting?: Set<string> }).giftfitStarting ??= new Set<string>());

async function submit(g: Gift, f: Fitting, personImageId: string) {
  if (starting.has(f.id)) return;
  starting.add(f.id);
  try {
    const garment = garmentById(f.garment_id)!;
    const garmentId = f.garment_image_id ?? (await garmentImageId(garment, { mode: serviceOf(g), giftId: f.gift_id }));
    if (!f.garment_image_id) await run("UPDATE fittings SET garment_image_id=? WHERE id=?", [garmentId, f.id]);
    // The garment upload can be slow, and the gift may have closed meanwhile. The same check runs
    // again before every HTTP attempt (giftClosed in clothsy.ts), so a retry cannot slip past it.
    if (!(await mayStart(f.idempotency_key))) {
      if (g.mode === "live") await releaseStart(f.idempotency_key);
      return;
    }
    const sent = clock();
    const job = await client({ mode: serviceOf(g), giftId: f.gift_id }).tryons.create({
      person: { imageId: personImageId },
      garment: { imageId: garmentId },
      title: garment.title,
      consent: true,
      idempotencyKey: f.idempotency_key,
    });
    // A piece that waited for its turn is timed from its own start, not from the photo.
    await run(
      "UPDATE fittings SET job_id=?, last_poll_at=?, started_at=CASE WHEN waiting=1 THEN ? ELSE started_at END, waiting=0 WHERE id=? AND state='fitting' AND EXISTS(SELECT 1 FROM gifts WHERE id=fittings.gift_id AND state='fitting')",
      [job.id, clock(), sent, f.id],
    );
  } finally {
    starting.delete(f.id);
  }
}

const RETAKE = new Set(["PERSON_PHOTO_REJECTED", "IMAGE_REJECTED", "UNSUPPORTED_IMAGE", "IMAGE_TOO_LARGE", "INVALID_IMAGE_ID"]);
const TRANSIENT = new Set(["RATE_LIMITED", "INTERNAL_ERROR", "START_FAILED", "UNAVAILABLE", "CONNECTION_ERROR", "TIMEOUT"]);
// Live: answers that say the service will not start anything now, whatever the photo.
const SERVICE_REFUSED = new Set(["UNAVAILABLE", "START_FAILED", "INSUFFICIENT_CREDITS", "INVALID_API_KEY", "FORBIDDEN"]);
// Live: a piece that ended for one of these failed because of the service, not the photo or the garment.
const SERVICE_FAILED = new Set([...SERVICE_REFUSED, ...TRANSIENT, "WAITING_TURN", "NO_RESULT"]);

async function onStartError(g: Gift, fid: string, e: unknown, canResume: boolean) {
  const { code: said, message, status } = errCode(e);
  const live = g.mode === "live";
  const code = live && status === 401 ? "INVALID_API_KEY" : live && status === 403 ? "FORBIDDEN" : said;
  const f = await fById(fid);
  if (code === "GIFT_CLOSED" || f.state !== "fitting") {
    // Nothing more is sent; the close settles the fittings.
    if (live) await releaseStart(f.idempotency_key);
    return;
  }
  if (live && canResume && (code === "WAITING_TURN" || code === "RATE_LIMITED")) {
    await run("UPDATE fittings SET waiting=1 WHERE id=? AND state='fitting' AND job_id IS NULL", [fid]);
    return;
  }
  if (TRANSIENT.has(code) && canResume) return; // advance() resumes later with the SAME key
  if (live) {
    if (code === "INSUFFICIENT_CREDITS") await setLiveOff("used_up");
    if (code === "INVALID_API_KEY" || code === "FORBIDDEN") await setLiveOff("down");
  }
  const reason = RETAKE.has(code)
    ? message
    : code === "GARMENT_REJECTED"
      ? COPY[g.mode].garmentNo
      : COPY[g.mode].noStart;
  await fcas(f, "rejected", {
    reject_code: code,
    reject_reason: reason,
    needs_review: RETAKE.has(code) || code === "GARMENT_REJECTED" ? null : `${code}: ${message}`.slice(0, 300),
  });
  if (live) await releaseStart(f.idempotency_key);
}

/** Lazy, serverless-friendly progress: every status read may move the gift on. */
export async function advance(g: Gift): Promise<Gift> {
  const now = clock();
  if (g.state !== "expired" && now > g.expires_at) {
    const next = await closeGift(g, "expired", { person_image_id: null });
    return next ?? advance(await byId(g.id));
  }
  if (g.state !== "fitting") return g;
  // Nothing of this gift can be shown any more, so do not keep the photo for it.
  const gone = unavailable(g);
  if (gone) return stopFitting(g, "GARMENT_UNAVAILABLE", gone);
  if (g.mode === "recorded") return replay(g, now);
  const pieces = await fittingsOf(g);
  // The server went down before the pieces were written: nothing was sent, so the photo is asked for again.
  if (!pieces.length && now - Number(g.fit_started_at) > UPLOAD_LIMIT_MS)
    return (await cas(g, "rejected", { reject_code: "UPLOAD_LOST", reject_reason: UPLOAD_LOST })) ?? byId(g.id);
  const open = pieces.filter((f) => f.state === "fitting");
  await Promise.all(open.map((f) => advanceFitting(g, f, now)));
  return settle(await byId(g.id));
}

/**
 * A recorded gift moves by the clock alone: a piece is ready once its own measured time has passed.
 * The pieces are written here, not at the start, so a server that stops in between loses nothing.
 */
async function replay(g: Gift, now: number): Promise<Gift> {
  const started = Number(g.fit_started_at);
  for (const [idx, id] of idsOf(g).entries())
    await run(
      `INSERT OR IGNORE INTO fittings(id,gift_id,attempt,idx,garment_id,state,version,idempotency_key,started_at)
       SELECT ?,id,attempt,?,?,'fitting',0,?,? FROM gifts WHERE id=? AND attempt=? AND state='fitting'`,
      [`${g.id}-a${g.attempt}-g${idx}`, idx, id, `replay-${g.id}-a${g.attempt}-g${idx}`, started, g.id, g.attempt],
    );
  for (const f of await fittingsOf(g)) {
    const { ms, at, seconds } = recordedPiece(f.garment_id);
    if (f.state !== "fitting" || now - started < ms) continue;
    if (!(await fcas(f, "done", { result_alt: COPY.recorded.alt(g.recipient_name, garmentById(f.garment_id)!.title), fit_seconds: seconds }))) continue;
    // One log row per piece, marked as a replay. It is no request, so it has no status and no key.
    await run("INSERT INTO request_log(at,mode,gift_id,method,path,attempt,ms,note) VALUES(?,'recorded',?,'REPLAY',?,1,?,?)", [now, g.id, f.garment_id, ms, `recorded ${at}`]);
  }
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

  if (!f.job_id && !g.person_image_id) {
    // The server went down during the upload. The photo is not kept anywhere, so nothing can resume it.
    if (now - f.started_at > UPLOAD_LIMIT_MS) {
      await fcas(f, "rejected", { reject_code: "UPLOAD_LOST", reject_reason: UPLOAD_LOST });
      if (g.mode === "live") await releaseStart(f.idempotency_key);
    }
    return;
  }
  if (!f.job_id) {
    // Crash or transient error between upload and create: re-send with the SAME key.
    if (g.person_image_id && (f.waiting || now - f.started_at > RESUME_AFTER_MS)) {
      try {
        await submit(g, f, g.person_image_id);
      } catch (e) {
        await onStartError(g, f.id, e, g.mode === "mock" || now - f.started_at < (f.waiting ? PLACE_LIMIT_MS : START_LIMIT_MS));
      }
    }
    return;
  }

  const live = g.mode === "live";
  try {
    const t = await client({ mode: serviceOf(g), giftId: g.id }).tryons.retrieve(f.job_id);
    if (live && (t.status === "success" || t.status === "failed")) await endStart(f.idempotency_key);
    if (t.status === "success" && t.resultUrl) {
      let picture: Buffer;
      try {
        // Live: kept and served byte for byte, with Clothsy's AI label inside. The page carries the caption.
        const bytes = await resultBytes(t.resultUrl, { mode: serviceOf(g), giftId: g.id });
        picture = live ? bytes : await burnCaption(bytes);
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
        result_jpeg: picture,
        result_alt: COPY[g.mode].alt(g.recipient_name, garment.title),
        fit_seconds: Math.round((now - f.started_at) / 100) / 10,
      });
      return;
    }
    if (t.status === "failed") {
      await fcas(f, "rejected", {
        reject_code: "TRYON_FAILED",
        reject_reason: t.message || COPY[g.mode].noFinish,
      });
      return;
    }
    if (now - f.started_at > REVIEW_AFTER_MS && !f.needs_review) {
      await run("UPDATE fittings SET needs_review=? WHERE id=?", ["Fitting pending over 5 minutes", f.id]);
      await run("UPDATE gifts SET needs_review=? WHERE id=? AND state='fitting'", ["Fitting pending over 5 minutes", g.id]);
    }
  } catch (e) {
    const { code, message, status } = errCode(e);
    if (live && (status === 401 || status === 403)) await setLiveOff("down");
    if (!TRANSIENT.has(code)) {
      await run("UPDATE fittings SET needs_review=? WHERE id=?", [`${code}: ${message}`.slice(0, 300), f.id]);
      await run("UPDATE gifts SET needs_review=? WHERE id=? AND state='fitting'", [`${code}: ${message}`.slice(0, 300), g.id]);
    }
  }
  if (live && now - f.started_at > RESULT_LIMIT_MS)
    await fcas(await fById(f.id), "rejected", { reject_code: "NO_RESULT", reject_reason: COPY.live.noResult, needs_review: "NO_RESULT: no finished try-on after 15 minutes" });
}

/** When every fitting has settled: >=1 done -> gift done; all rejected -> gift rejected (retake). */
async function settle(g: Gift): Promise<Gift> {
  if (g.state !== "fitting") return g;
  const fs = await fittingsOf(g);
  if (!fs.length || fs.some((f) => f.state === "fitting")) return g;
  const done = fs.filter((f) => f.state === "done");
  const review = fs.map((f) => f.needs_review).find(Boolean) ?? g.needs_review;
  const now = clock();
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
  if (g.mode === "live" && fs.every((f) => SERVICE_FAILED.has(f.reject_code ?? ""))) {
    const off: OffReason = fs.some((f) => f.reject_code === "INSUFFICIENT_CREDITS") ? "used_up" : "down";
    await setLiveOff(off);
    return (await cas(g, "rejected", { reject_code: LIVE_OFF[off], reject_reason: null, person_image_id: null, needs_review: review })) ?? byId(g.id);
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
  if (g.mode === "recorded") {
    const f = (await fittingsOf(g)).find((x) => x.idx === idx && x.state === "done");
    return f ? recordedPicture(f.garment_id) : null; // the shipped file, byte for byte
  }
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
  const off = offReason(g);
  // "No credit was used" is said only when no call can have started the try-on.
  const noCredit = await Promise.all(fs.map((f) => (g.mode === "live" && f.state === "rejected" ? neverStarted(f.idempotency_key) : false)));
  return {
    mode: g.mode, // the photo wording on screen depends on who really holds the photo
    modeNote: g.mode_note,
    photoSent: g.mode === "live" ? g.live_photo_at !== null : g.mode === "mock" && g.attempt > 0,
    livePhoto: g.live_photo_at !== null, // a photo of this gift is with Clothsy AI, whatever the mode is now
    liveFailed: off,
    noCredit: fs.length ? noCredit.every(Boolean) : await giftNeverStarted(g.id),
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
    serverNow: clock(),
    expiresAt: g.expires_at,
    erased: g.state === "expired" && g.reject_code === "ERASED", // deleted by the recipient, not timed out
    rejectCode: g.state === "rejected" ? g.reject_code : null,
    rejectReason: g.state === "rejected" ? (kind === "r" ? g.reject_reason : off ? null : "The photo needs a retake.") : null,
    pick: g.pick === null ? null : g.pick === "none" ? "none" : Number(g.pick),
    fittings: fs.map((f, i) => ({
      idx: f.idx,
      garment: garmentById(f.garment_id)!,
      state: f.state,
      waiting: f.state === "fitting" && Number(f.waiting) === 1,
      noCredit: noCredit[i],
      fitSeconds: f.fit_seconds,
      result:
        g.state === "done" && f.state === "done"
          ? { src: `/api/gifts/${kind}/${tok}/result?f=${f.idx}&v=${f.version}`, alt: f.result_alt ?? "" }
          : null,
      rejectReason: f.state === "rejected" ? (kind === "r" ? f.reject_reason : COPY[g.mode].pieceNo) : null,
    })),
    ...(kind === "g" ? { recipientPath: `/r/${g.recipient_token}` } : {}),
  };
}
