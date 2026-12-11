// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import type { Database } from "./database";

const MINUTE = 60_000;
const DAY = 86_400_000;

/**
 * Per-subject limits. Each name lists fixed windows, shortest first; a request passes only if it is
 * within every window. Posts, image uploads, comments and votes are limited per user; token exchanges and MCP requests per
 * (hashed) IP address. An agent's MCP session is a few requests to start, then one per tool call.
 */
export const LIMITS = {
  post: [
    { window: 10 * MINUTE, max: 5 },
    { window: DAY, max: 20 },
  ],
  // Four images for each post allowed, with room to retry a few.
  upload: [
    { window: 10 * MINUTE, max: 30 },
    { window: DAY, max: 100 },
  ],
  // Comments, per user: a lively thread, but not a flood.
  comment: [
    { window: 10 * MINUTE, max: 10 },
    { window: DAY, max: 100 },
  ],
  vote: [{ window: MINUTE, max: 60 }],
  exchange: [{ window: MINUTE, max: 20 }],
  mcp: [{ window: MINUTE, max: 60 }],
} as const satisfies Record<string, readonly { window: number; max: number }[]>;

export type LimitName = keyof typeof LIMITS;

/**
 * Counts one request against a limit's windows, shortest first, and stops at the first window
 * that is full. A refused request is never counted in the longer windows, so retrying after a
 * 429 can't use up the daily allowance. Returns null when the request is allowed, or the seconds
 * until the full window resets (for Retry-After).
 */
export async function consume(db: Database, name: LimitName, subject: string, now = Date.now()) {
  for (const { window, max } of LIMITS[name]) {
    const start = Math.floor(now / window) * window;
    const count = await db.countRequest(`${name}:${window}:${subject}`, start, start + window);
    if (count > max) return Math.max(1, Math.ceil((start + window - now) / 1000));
  }
  return null;
}
