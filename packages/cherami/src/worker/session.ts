const DAY = 86_400_000;

/** `__Host-` pins the cookie to this exact host, over HTTPS, for every path. */
export const SESSION_COOKIE = "__Host-cherami_session";
/** Sessions last 30 days and are renewed while in use, once less than half is left. */
export const SESSION_TTL = 30 * DAY;
const RENEW_BELOW = SESSION_TTL / 2;

export interface Session {
  idHash: string;
  userId: number;
  hostUserId: string;
  displayName: string;
  expiresAt: number;
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

export async function sha256(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function readSessionToken(request: Request): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === SESSION_COOKIE) return value.join("=") || null;
  }
  return null;
}

export function sessionCookie(token: string, expiresAt: number, now = Date.now()) {
  const maxAge = Math.max(0, Math.floor((expiresAt - now) / 1000));
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

export const clearedSessionCookie = () => `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

/** A new session: an opaque random 256-bit value for the cookie, and only its hash in D1. */
export async function newSession(userId: number, now = Date.now()) {
  const token = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const idHash = await sha256(token);
  return { token, idHash, userId, expiresAt: now + SESSION_TTL };
}

export function insertSession(
  db: D1Database,
  session: { idHash: string; userId: number; expiresAt: number },
  now = Date.now(),
) {
  return db
    .prepare("INSERT INTO sessions (id_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .bind(session.idHash, session.userId, now, session.expiresAt);
}

export async function findSession(db: D1Database, token: string, now = Date.now()): Promise<Session | null> {
  if (!/^[\w-]{43}$/.test(token)) return null;
  const row = await db
    .prepare(
      `SELECT s.id_hash, s.user_id, s.expires_at, u.host_user_id, u.display_name
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id_hash = ? AND s.expires_at > ?`,
    )
    .bind(await sha256(token), now)
    .first<{ id_hash: string; user_id: number; expires_at: number; host_user_id: string; display_name: string }>();
  if (!row) return null;
  return {
    idHash: row.id_hash,
    userId: row.user_id,
    hostUserId: row.host_user_id,
    displayName: row.display_name,
    expiresAt: row.expires_at,
  };
}

/** Extends a session that is past half its life. Returns the new expiry, or null if unchanged. */
export async function renewSession(db: D1Database, session: Session, now = Date.now()) {
  if (session.expiresAt - now > RENEW_BELOW) return null;
  const expiresAt = now + SESSION_TTL;
  await db.prepare("UPDATE sessions SET expires_at = ? WHERE id_hash = ?").bind(expiresAt, session.idHash).run();
  return expiresAt;
}

export function deleteSession(db: D1Database, idHash: string) {
  return db.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(idHash);
}
