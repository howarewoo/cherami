// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { cookieScope } from "../config/location";
import type { Database } from "./database";

const DAY = 86_400_000;

/** `__Host-` pins the cookie to this exact host, over HTTPS, for every path. */
export const SESSION_COOKIE = "__Host-cherami_session";
/**
 * A board under a path keeps its session to that path. `__Host-` requires `Path=/`, which would
 * send the board's session with every request to the rest of the site, so it's `__Secure-`
 * instead: HTTPS only, and `Path` set to the board's path with a trailing slash.
 */
export const PATH_SESSION_COOKIE = "__Secure-cherami_session";

/** The session cookie's name and `Path` for a board at `basePath` ("" at the root of its host). */
export const sessionScope = (basePath = "") => cookieScope("cherami_session", basePath);
/** Sessions last 30 days and are renewed while in use, once less than half is left. */
export const SESSION_TTL = 30 * DAY;
const RENEW_BELOW = SESSION_TTL / 2;

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

export async function sha256(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function readSessionToken(request: Request, basePath = ""): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  const scope = sessionScope(basePath);
  for (const part of header.split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === scope.name) return value.join("=") || null;
  }
  return null;
}

export function sessionCookie(token: string, expiresAt: number, now = Date.now(), basePath = "") {
  const maxAge = Math.max(0, Math.floor((expiresAt - now) / 1000));
  const { name, path } = sessionScope(basePath);
  return `${name}=${token}; Path=${path}; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

export const clearedSessionCookie = (basePath = "") => {
  const { name, path } = sessionScope(basePath);
  return `${name}=; Path=${path}; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
};

/** Starts a session: an opaque random 256-bit value for the cookie, and only its hash stored. */
export async function startSession(db: Database, userId: number, now = Date.now()) {
  const token = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const expiresAt = now + SESSION_TTL;
  await db.createSession({ idHash: await sha256(token), userId, expiresAt }, now);
  return { token, expiresAt };
}

/** The live session a cookie value names, renewed when past half its life. */
export async function resumeSession(db: Database, token: string, now = Date.now()) {
  if (!/^[\w-]{43}$/.test(token)) return null;
  const idHash = await sha256(token);
  const session = await db.findSession(idHash, now);
  if (!session) return null;
  let renewedUntil: number | null = null;
  if (session.expiresAt - now <= RENEW_BELOW) {
    renewedUntil = now + SESSION_TTL;
    await db.extendSession(idHash, renewedUntil);
  }
  return { ...session, idHash, renewedUntil };
}
