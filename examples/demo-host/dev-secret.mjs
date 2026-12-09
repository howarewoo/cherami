// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// The secret the demo board (apps/app) and the stand-in Lantern (dev-host.mjs) share, for local
// development only. It lives in apps/app/.dev.vars, which Wrangler reads and git ignores. Both
// processes start together under `pnpm dev`, so whichever comes first makes it: an exclusive create,
// and the other reads it. A CHERAMI_SECRET line already there is kept.
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";

export const DEV_VARS = new URL("../../apps/app/.dev.vars", import.meta.url);
const LINE = /^CHERAMI_SECRET=(.*)$/m;

/** The dev secret, made on the first run. */
export function devSecret() {
  const line = `CHERAMI_SECRET=${randomBytes(32).toString("base64url")}\n`;
  try {
    writeFileSync(DEV_VARS, line, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const current = readFileSync(DEV_VARS, "utf8");
    const found = LINE.exec(current)?.[1];
    if (found) return found.trim();
    appendFileSync(DEV_VARS, `${current && !current.endsWith("\n") ? "\n" : ""}${line}`);
  }
  return LINE.exec(readFileSync(DEV_VARS, "utf8"))[1].trim();
}
