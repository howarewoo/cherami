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
export async function consume(db: D1Database, name: LimitName, subject: string, now = Date.now()) {
  const windows = LIMITS[name];
  const results = await db.batch<{ count: number }>(
    windows.map(({ window }) => {
      const start = Math.floor(now / window) * window;
      return db
        .prepare(
          `INSERT INTO rate_limits (key, window_start, count, expires_at) VALUES (?, ?, 1, ?)
           ON CONFLICT (key, window_start) DO UPDATE SET count = count + 1
           RETURNING count`,
        )
        .bind(`${name}:${window}:${subject}`, start, start + window);
    }),
  );
  let retryAfter = 0;
  windows.forEach(({ window, max }, index) => {
    const count = results[index]?.results[0]?.count ?? 0;
    if (count > max) {
      const reset = Math.floor(now / window) * window + window;
      retryAfter = Math.max(retryAfter, Math.ceil((reset - now) / 1000));
    }
  });
  return retryAfter > 0 ? retryAfter : null;
}
