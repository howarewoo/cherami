// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// Gets the board's local D1 database ready before `pnpm dev` (this app's predev script).
// A new database is migrated and seeded with the sample posts. An existing one only gets its
// pending migrations, so local data is never wiped and the samples are never added twice.
// It uses this app's db:migrate and db:seed, so the state stays in apps/app/.wrangler/.
// It also makes sure .dev.vars has the CHERAMI_SECRET the stand-in Lantern signs in with.
import { spawnSync } from "node:child_process";
// @ts-expect-error: a plain .mjs dev script, with no types.
import { devSecret } from "../../../examples/demo-host/dev-secret.mjs";

devSecret();

const cwd = new URL("..", import.meta.url).pathname;

// Output is piped, not a terminal, so Wrangler applies migrations without asking to confirm.
// It is printed only when a command fails.
function run(...args: string[]) {
  const result = spawnSync("pnpm", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  if (result.status !== 0) {
    process.stdout.write(result.stdout ?? "");
    console.error(`dev-db: pnpm ${args.join(" ")} failed`);
    process.exit(1);
  }
  return result.stdout;
}

// Wrangler records applied migrations in d1_migrations, so a database without it is new.
const query = "SELECT count(*) AS n FROM sqlite_master WHERE name = 'd1_migrations'";
const [{ results }] = JSON.parse(
  run("exec", "wrangler", "d1", "execute", "DB", "--local", "--json", "--command", query),
);
const isNew = results[0].n === 0;

run("db:migrate");
if (isNew) run("db:seed");
console.log(
  isNew ? "dev-db: created the local D1 database with the sample posts" : "dev-db: local D1 database is up to date",
);
