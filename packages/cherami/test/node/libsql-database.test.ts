// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { createClient, type Client } from "@libsql/client";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach } from "vitest";
import { libsqlTarget, migrate } from "../../src/cli/migrate";
import { libsqlDatabase } from "../../src/worker/libsql";
import { databaseContract } from "../worker/database-contract";

// The libSQL adapter runs the D1 adapter's SQL on the same migrations, applied by cherami migrate.
const MIGRATIONS = "src/worker/d1/migrations";
const dir = mkdtempSync(join(tmpdir(), "cherami-libsql-"));
let client: Client | undefined;
let n = 0;

async function fresh(url: string) {
  client = createClient({ url });
  await migrate(libsqlTarget(client), MIGRATIONS);
  const opened = client;
  return {
    db: libsqlDatabase(opened),
    deletePost: async (id: number) => {
      await opened.execute({ sql: "DELETE FROM posts WHERE id = ?", args: [id] });
    },
  };
}

afterEach(() => client?.close());
afterAll(() => rmSync(dir, { recursive: true, force: true }));

databaseContract("libSQL in memory", () => fresh(":memory:"));
databaseContract("libSQL on a file", () => fresh(`file:${join(dir, `board-${n++}.db`)}`));
