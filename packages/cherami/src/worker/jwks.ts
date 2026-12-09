// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import type { JSONWebKeySet } from "jose";
import { SignInUnavailable } from "./auth";

const SECOND = 1000;
const FETCH_TIMEOUT = 3 * SECOND;
const DEFAULT_FRESH = 600 * SECOND;
const MIN_FRESH = 300 * SECOND;
const MAX_FRESH = 3600 * SECOND;
/** An unknown key ID refetches the set at most this often (key rotation). */
const FORCE_INTERVAL = 30 * SECOND;
/** When the host is unreachable, keys fetched within this long still verify tokens. */
const STALE_LIMIT = 24 * 3600 * SECOND;

interface Entry {
  jwks: JSONWebKeySet;
  fetchedAt: number;
  freshUntil: number;
  forcedAt: number;
}

/**
 * Where the keys come from: the host's JWKS URL, or a function the host passes in-process
 * (`jwtAuth({ keys })`), cached under the board's origin.
 */
export type KeySource = string | { id: string; keys: () => Promise<JSONWebKeySet> };

// Two layers: this isolate's memory, then the data centre's Cache API, then the host. Keys from
// an in-process source skip the Cache API.
const memory = new Map<string, Entry>();
const cacheKey = (url: string) => `https://cherami.internal/jwks?url=${encodeURIComponent(url)}`;
// The Workers cache (`caches.default`); the DOM typings in this project don't declare it.
const cache = () => (typeof caches === "undefined" ? null : (caches as unknown as { default: Cache }).default);

function freshFor(cacheControl: string | null) {
  const maxAge = /max-age=(\d+)/.exec(cacheControl ?? "")?.[1];
  if (!maxAge) return DEFAULT_FRESH;
  return Math.min(MAX_FRESH, Math.max(MIN_FRESH, Number(maxAge) * SECOND));
}

function isKeySet(value: unknown): value is JSONWebKeySet {
  return (
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as { keys?: unknown }).keys) &&
    (value as { keys: unknown[] }).keys.every((key) => typeof key === "object" && key !== null)
  );
}

async function fromCacheApi(url: string, now: number): Promise<Entry | null> {
  const response = await cache()?.match(cacheKey(url));
  if (!response) return null;
  const fetchedAt = Number(response.headers.get("x-cherami-fetched-at"));
  const freshUntil = Number(response.headers.get("x-cherami-fresh-until"));
  const jwks: unknown = await response.json().catch(() => null);
  if (!isKeySet(jwks) || !(freshUntil > now)) return null;
  return { jwks, fetchedAt, freshUntil, forcedAt: 0 };
}

async function fromHost(url: string, now: number): Promise<Entry> {
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT),
  });
  if (!response.ok) throw new Error(`JWKS answered ${response.status}`);
  const jwks: unknown = await response.json();
  if (!isKeySet(jwks)) throw new Error("JWKS is not a key set");
  const fresh = freshFor(response.headers.get("cache-control"));
  const entry = { jwks, fetchedAt: now, freshUntil: now + fresh, forcedAt: 0 };
  await cache()
    ?.put(
      cacheKey(url),
      new Response(JSON.stringify(jwks), {
        headers: {
          "content-type": "application/json",
          "cache-control": `max-age=${Math.ceil(fresh / SECOND)}`,
          "x-cherami-fetched-at": String(now),
          "x-cherami-fresh-until": String(entry.freshUntil),
        },
      }),
    )
    .catch(() => undefined);
  return entry;
}

async function fromSource(keys: () => Promise<JSONWebKeySet>, now: number): Promise<Entry> {
  const jwks: unknown = await keys();
  if (!isKeySet(jwks)) throw new Error("the key source didn't return a key set");
  return { jwks, fetchedAt: now, freshUntil: now + DEFAULT_FRESH, forcedAt: 0 };
}

const sourceId = (source: KeySource) => (typeof source === "string" ? source : `keys:${source.id}`);

/**
 * The host's key set. Cached for the response's max-age (clamped to 5–60 minutes, 10 by default).
 * `force` refetches, for a token signed with a key ID the cache doesn't know (at most every 30s).
 * If the host can't be reached, keys fetched in the last 24 hours keep working. An in-process
 * source is read the same way, fresh for 10 minutes.
 */
export async function getJwks(source: KeySource, { force = false, now = Date.now() } = {}): Promise<JSONWebKeySet> {
  const id = sourceId(source);
  let entry = memory.get(id) ?? null;
  if (entry && !force && now < entry.freshUntil) return entry.jwks;
  if (entry && force && now - entry.forcedAt < FORCE_INTERVAL) return entry.jwks;
  if (!force && !entry && typeof source === "string") {
    entry = await fromCacheApi(source, now);
    if (entry) {
      memory.set(id, entry);
      return entry.jwks;
    }
  }
  try {
    const fetched = typeof source === "string" ? await fromHost(source, now) : await fromSource(source.keys, now);
    if (force) fetched.forcedAt = now;
    memory.set(id, fetched);
    return fetched.jwks;
  } catch (error) {
    if (entry && now - entry.fetchedAt < STALE_LIMIT) {
      if (force) entry.forcedAt = now;
      return entry.jwks;
    }
    throw new SignInUnavailable("The host's keys can't be fetched", { cause: error });
  }
}

/** Forgets cached keys (tests, and a host config change). */
export async function clearJwksCache(source: KeySource) {
  memory.delete(sourceId(source));
  if (typeof source === "string") await cache()?.delete(cacheKey(source));
}
