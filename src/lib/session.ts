import { cookies } from "next/headers";
import { db, now } from "./db";
import { config } from "./env";
import { hmac, randomId, safeEqual } from "./crypto";

/**
 * Opaque session ids stored in SQLite, handed to the browser inside an
 * HMAC-signed httpOnly cookie. A session points at a `sources` row (the
 * connected account the dashboard is currently showing).
 */

const COOKIE = "mailmind_session";
const TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function sign(id: string): string {
  return `${id}.${hmac(id, config.sessionSecret)}`;
}

function unsign(value: string): string | null {
  const idx = value.lastIndexOf(".");
  if (idx <= 0) return null;
  const id = value.slice(0, idx);
  const sig = value.slice(idx + 1);
  if (!safeEqual(sig, hmac(id, config.sessionSecret))) return null;
  return id;
}

export async function createSession(sourceId: string): Promise<void> {
  const id = randomId(32);
  db()
    .prepare(
      `INSERT INTO sessions (id, source_id, created_at, expires_at) VALUES (?, ?, ?, ?)`,
    )
    .run(id, sourceId, now(), now() + TTL_MS);

  const store = await cookies();
  store.set(COOKIE, sign(id), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: TTL_MS / 1000,
    secure: process.env.NODE_ENV === "production",
  });
}

export type CurrentSource = {
  id: string;
  connector: string;
  email: string;
  name: string | null;
};

export async function currentSource(): Promise<CurrentSource | null> {
  if (!config.sessionSecret) return null;
  const store = await cookies();
  const raw = store.get(COOKIE)?.value;
  if (!raw) return null;
  const id = unsign(raw);
  if (!id) return null;

  const row = db()
    .prepare(
      `SELECT src.id, src.connector, src.account_email AS email, src.account_name AS name, s.expires_at
       FROM sessions s JOIN sources src ON src.id = s.source_id
       WHERE s.id = ?`,
    )
    .get(id) as (CurrentSource & { expires_at: number }) | undefined;
  if (!row) return null;
  if (row.expires_at < now()) {
    db().prepare(`DELETE FROM sessions WHERE id = ?`).run(id);
    return null;
  }
  return { id: row.id, connector: row.connector, email: row.email, name: row.name };
}

export async function destroySession(): Promise<void> {
  const store = await cookies();
  const raw = store.get(COOKIE)?.value;
  if (raw) {
    const id = unsign(raw);
    if (id) db().prepare(`DELETE FROM sessions WHERE id = ?`).run(id);
  }
  store.delete(COOKIE);
}

/** Throws a 401-shaped error for API routes. */
export async function requireSource(): Promise<CurrentSource> {
  const source = await currentSource();
  if (!source) {
    const err = new Error("Not signed in") as Error & { status?: number };
    err.status = 401;
    throw err;
  }
  return source;
}
