import "server-only";
import { createClient, type Client, type InValue } from "@libsql/client";
import { mkdirSync } from "node:fs";
import { now } from "./clock";

// One libSQL client for the whole server. Locally it is a SQLite file; on Vercel
// the same code points at a Turso database (DATABASE_URL=libsql://..., free tier).
// Every gift state change is a compare-and-set on the `version` column.

const SCHEMA = [
  // One gift = one recipient, one consent, one selfie, a shortlist of 1-3 garments.
  `CREATE TABLE IF NOT EXISTS gifts (
    id TEXT PRIMARY KEY,
    giver_token TEXT UNIQUE NOT NULL,
    recipient_token TEXT UNIQUE NOT NULL,
    giver_name TEXT NOT NULL,
    recipient_name TEXT NOT NULL,
    shortlist TEXT NOT NULL,
    state TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 0,
    attempt INTEGER NOT NULL DEFAULT 0,
    consent_at INTEGER,
    consent_adult INTEGER,
    consent_device TEXT,
    person_image_id TEXT,
    fit_started_at INTEGER,
    reject_code TEXT,
    reject_reason TEXT,
    fit_seconds REAL,
    pick TEXT,
    needs_review TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    mode TEXT NOT NULL DEFAULT 'mock',
    mode_note TEXT,
    live_photo_at INTEGER
  )`,
  // One fitting = one Clothsy try-on (one garment, one Idempotency-Key, at most one credit).
  `CREATE TABLE IF NOT EXISTS fittings (
    id TEXT PRIMARY KEY,
    gift_id TEXT NOT NULL,
    attempt INTEGER NOT NULL,
    idx INTEGER NOT NULL,
    garment_id TEXT NOT NULL,
    state TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 0,
    idempotency_key TEXT UNIQUE NOT NULL,
    job_id TEXT,
    started_at INTEGER NOT NULL,
    last_poll_at INTEGER,
    reject_code TEXT,
    reject_reason TEXT,
    result_jpeg BLOB,
    result_alt TEXT,
    fit_seconds REAL,
    needs_review TEXT,
    waiting INTEGER NOT NULL DEFAULT 0,
    garment_image_id TEXT,
    UNIQUE (gift_id, attempt, idx)
  )`,
  `CREATE TABLE IF NOT EXISTS request_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    mode TEXT NOT NULL,
    gift_id TEXT,
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    idempotency_key TEXT,
    attempt INTEGER NOT NULL,
    status INTEGER,
    code TEXT,
    ms INTEGER,
    consent INTEGER,
    note TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS garment_uploads (
    garment_id TEXT NOT NULL,
    mode TEXT NOT NULL,
    image_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    PRIMARY KEY (garment_id, mode)
  )`,
  // Live mode only. live_starts: one row per live try-on we set out to start (for the daily and the
  // per-visitor limit; visitor is a keyed hash, dropped after 24 h; ended_at: when we saw it end). live_posts: when each POST
  // /tryons left, for the 12-a-minute rule. live_state: credits last read, and "live is off".
  `CREATE TABLE IF NOT EXISTS live_starts (key TEXT PRIMARY KEY, at INTEGER NOT NULL, visitor TEXT, ended_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS live_posts (at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS live_state (k TEXT PRIMARY KEY, v TEXT, at INTEGER NOT NULL)`,
  // Mock Clothsy side (only filled by gifts in mock mode). It plays the vendor's storage,
  // but it is our database, so in mock mode a real selfie is held here for a short time.
  // `bytes` comes last so the sweep can read the other columns without loading photos.
  `CREATE TABLE IF NOT EXISTS mock_uploads (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('person','garment')),
    gift_id TEXT,
    created_at INTEGER NOT NULL,
    bytes BLOB NOT NULL,
    CHECK (kind = 'garment' OR gift_id IS NOT NULL)
  )`,
  // The one place a selfie is deleted. Whenever a gift is written with any state other than
  // 'fitting' (done, rejected, declined, expired), its photo goes in the same transaction,
  // whichever route or function did it. Uploads need a 'fitting' gift (see mock-clothsy.ts),
  // so a photo cannot arrive after its gift has closed.
  `CREATE TRIGGER IF NOT EXISTS gift_left_fitting_delete_photo
    AFTER UPDATE OF state ON gifts WHEN NEW.state <> 'fitting'
    BEGIN DELETE FROM mock_uploads WHERE kind = 'person' AND gift_id = NEW.id; END`,
  `CREATE TABLE IF NOT EXISTS mock_jobs (
    id TEXT PRIMARY KEY,
    idempotency_key TEXT UNIQUE NOT NULL,
    person_image_id TEXT NOT NULL,
    garment_image_id TEXT NOT NULL,
    title TEXT,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    charged INTEGER NOT NULL DEFAULT 0,
    message TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS mock_config (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS gifts_open_expiry ON gifts(expires_at) WHERE state <> 'expired'`,
];

// On globalThis so every route bundle in this process shares one client.
const shared = globalThis as unknown as { giftfitDb?: Client; giftfitReady?: Promise<void> | null };
const dbUrl = () => process.env.DATABASE_URL || "file:./data/giftfit.db";
const isFile = () => dbUrl().startsWith("file:");

function getClient(): Client {
  if (!shared.giftfitDb) {
    if (isFile()) mkdirSync("./data", { recursive: true });
    shared.giftfitDb = createClient({
      url: dbUrl(),
      authToken: process.env.DATABASE_AUTH_TOKEN || undefined,
      // One connection for a local file: the client pools up to 20 by default, and a PRAGMA
      // such as secure_delete only holds on the connection that ran it.
      ...(isFile() ? { concurrency: 1, timeout: 5000 } : {}),
    });
  }
  return shared.giftfitDb;
}

/**
 * Databases made before 2027-01-01 have no mode per gift. A gift that has talked to a service keeps
 * the mode of that talk. One that was agreed to but never fitted does not say which text was read,
 * so it is asked again. One batch: it happens whole or not at all.
 */
async function addGiftMode(c: Client) {
  const has = async (t: string, col: string) => (await c.execute(`SELECT 1 FROM pragma_table_info('${t}') WHERE name='${col}'`)).rows.length > 0;
  if (!(await has("gifts", "mode"))) {
    await c.batch(
      [
        "ALTER TABLE gifts ADD COLUMN mode TEXT NOT NULL DEFAULT 'mock'",
        "ALTER TABLE gifts ADD COLUMN mode_note TEXT",
        "ALTER TABLE gifts ADD COLUMN live_photo_at INTEGER",
        "UPDATE gifts SET mode=COALESCE((SELECT mode FROM request_log r WHERE r.gift_id=gifts.id ORDER BY seq DESC LIMIT 1),'mock')",
        `UPDATE gifts SET state='created', version=version+1, consent_at=NULL, consent_adult=NULL, consent_device=NULL
         WHERE state='consented' AND NOT EXISTS (SELECT 1 FROM request_log r WHERE r.gift_id=gifts.id)`,
      ],
      "write",
    );
  }
  if (!(await has("fittings", "waiting"))) {
    await c.batch(
      ["ALTER TABLE fittings ADD COLUMN waiting INTEGER NOT NULL DEFAULT 0", "ALTER TABLE fittings ADD COLUMN garment_image_id TEXT"],
      "write",
    );
  }
}

async function prepare(c: Client) {
  if (isFile()) {
    // Deleted photos must leave the file too. secure_delete zeroes freed pages, and the
    // rollback journal is removed at every commit (a WAL file would keep the old pages).
    await c.execute("PRAGMA journal_mode=DELETE");
    await c.execute("PRAGMA secure_delete=ON");
  }
  for (const s of SCHEMA) await c.execute(s);
  await addGiftMode(c);
  // When this database was made. A new one knows nothing of try-ons started before it (see creditsOk in live.ts).
  await c.execute({ sql: "INSERT OR IGNORE INTO live_state(k,v,at) VALUES('born',NULL,?)", args: [now()] });
  // Until 2026-12-22 the mock kept every upload, selfies included, in mock_images. Purge it.
  // Garment pictures are ours and simply upload again.
  const old = await c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mock_images'");
  if (old.rows.length) {
    await c.execute("DROP TABLE IF EXISTS mock_images");
    if (isFile()) await c.execute("VACUUM");
  }
  await c.execute("DELETE FROM garment_uploads WHERE mode='mock' AND image_id NOT IN (SELECT id FROM mock_uploads)");
}

export async function db(): Promise<Client> {
  const c = getClient();
  shared.giftfitReady ??= prepare(c).catch((e) => {
    shared.giftfitReady = null; // try again on the next request
    throw e;
  });
  await shared.giftfitReady;
  return c;
}

export async function run(sql: string, args: InValue[] = []) {
  const c = await db();
  return c.execute({ sql, args });
}

export async function one<T = Record<string, unknown>>(sql: string, args: InValue[] = []): Promise<T | null> {
  const r = await run(sql, args);
  return (r.rows[0] as unknown as T) ?? null;
}

export async function all<T = Record<string, unknown>>(sql: string, args: InValue[] = []): Promise<T[]> {
  const r = await run(sql, args);
  return r.rows as unknown as T[];
}
