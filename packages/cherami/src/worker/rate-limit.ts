import type { Database } from "./database";

const MINUTE = 60_000;
const DAY = 86_400_000;

/**
 * Per-subject limits. Each name lists fixed windows; a request passes only if it is within every
 * window. Posts and votes are limited per user; token exchanges per (hashed) IP address.
 */
export const LIMITS = {
  post: [
    { window: 10 * MINUTE, max: 5 },
    { window: DAY, max: 20 },
  ],
  vote: [{ window: MINUTE, max: 60 }],
  exchange: [{ window: MINUTE, max: 20 }],
} as const satisfies Record<string, readonly { window: number; max: number }[]>;

export type LimitName = keyof typeof LIMITS;

/**
 * Counts one request against every window of a limit. Returns null when it is allowed, or the
 * seconds until the fullest window resets (for Retry-After) when it is not.
 */
export async function consume(db: Database, name: LimitName, subject: string, now = Date.now()) {
  let retryAfter = 0;
  for (const { window, max } of LIMITS[name]) {
    const start = Math.floor(now / window) * window;
    const count = await db.countRequest(`${name}:${window}:${subject}`, start, start + window);
    if (count > max) retryAfter = Math.max(retryAfter, Math.ceil((start + window - now) / 1000));
  }
  return retryAfter > 0 ? retryAfter : null;
}
