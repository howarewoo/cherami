// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { createClient, type Client } from "@libsql/client";
import { Client as PgClient, Pool } from "pg";
import { afterAll, afterEach, describe } from "vitest";
import { libsqlTarget, migrate, postgresTarget } from "../../src/cli/migrate";
import { libsqlDatabase } from "../../src/worker/libsql";
import { postgresDatabase } from "../../src/worker/postgres";
import { commentRoutes } from "../worker/comments-contract";
import { createDatabase, POSTGRES_URL } from "./postgres";

// Comments through the routes on libSQL and Postgres (D1's run in test/worker/comments.test.ts).
let client: Client | undefined;
afterEach(() => client?.close());

commentRoutes("libSQL", async () => {
  client = createClient({ url: ":memory:" });
  await migrate(libsqlTarget(client), "src/worker/d1/migrations");
  return { db: libsqlDatabase(client) };
});

describe.skipIf(!POSTGRES_URL)("Postgres", () => {
  let database: Awaited<ReturnType<typeof createDatabase>> | undefined;
  let pool: Pool | undefined;
  afterAll(async () => {
    await pool?.end();
    await database?.drop();
  });
  commentRoutes("Postgres", async () => {
    if (!pool) {
      database = await createDatabase();
      const migrating = new PgClient({ connectionString: database.url });
      await migrating.connect();
      await migrate(postgresTarget(migrating), "src/worker/postgres/migrations");
      await migrating.end();
      pool = new Pool({ connectionString: database.url, max: 4 });
    } else {
      await pool.query(
        "TRUNCATE comments, post_images, users, posts, votes, handoff_tokens, sessions, rate_limits, moderation_events RESTART IDENTITY CASCADE",
      );
    }
    return { db: postgresDatabase(pool) };
  });
});
