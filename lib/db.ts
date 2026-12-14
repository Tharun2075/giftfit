import "server-only";
import { createClient, type Client, type InValue } from "@libsql/client";
import { mkdirSync } from "node:fs";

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
    expires_at INTEGER NOT NULL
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
  // Mock Clothsy side (only used when CLOTHSY_MODE=mock). This plays the vendor's
  // storage, not ours: Giftfit itself never stores the raw selfie.
  `CREATE TABLE IF NOT EXISTS mock_images (id TEXT PRIMARY KEY, bytes BLOB NOT NULL, created_at INTEGER NOT NULL)`,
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
];

let client: Client | null = null;
let ready: Promise<void> | null = null;

function getClient(): Client {
  if (!client) {
    const url = process.env.DATABASE_URL || "file:./data/giftfit.db";
    if (url.startsWith("file:")) mkdirSync("./data", { recursive: true });
    client = createClient({ url, authToken: process.env.DATABASE_AUTH_TOKEN || undefined });
  }
  return client;
}

export async function db(): Promise<Client> {
  const c = getClient();
  if (!ready) {
    ready = (async () => {
      if ((process.env.DATABASE_URL || "file:").startsWith("file:")) {
        await c.execute("PRAGMA journal_mode=WAL");
        await c.execute("PRAGMA busy_timeout=5000");
      }
      for (const s of SCHEMA) await c.execute(s);
    })();
  }
  await ready;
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
