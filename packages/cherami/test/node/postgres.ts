// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// A real Postgres server for the Postgres tests, from CHERAMI_TEST_POSTGRES_URL (CI runs a
// postgres service container). Without it the tests are skipped locally and fail in CI.
//   docker run -d --rm --name cherami-pg -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:5433:5432 postgres:17
//   CHERAMI_TEST_POSTGRES_URL=postgres://postgres:postgres@127.0.0.1:5433/postgres pnpm test
import { randomUUID } from "node:crypto";
import { Client } from "pg";

export const POSTGRES_URL = process.env.CHERAMI_TEST_POSTGRES_URL;
if (!POSTGRES_URL && process.env.CI) throw new Error("CI must set CHERAMI_TEST_POSTGRES_URL for the Postgres tests");

/** A new, empty database on the test server, and a way to drop it. */
export async function createDatabase() {
  const name = `cherami_test_${randomUUID().replaceAll("-", "")}`;
  const admin = new Client({ connectionString: POSTGRES_URL });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end();
  }
  const url = new URL(POSTGRES_URL!);
  url.pathname = `/${name}`;
  return {
    url: url.href,
    async drop() {
      const client = new Client({ connectionString: POSTGRES_URL });
      await client.connect();
      try {
        await client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      } finally {
        await client.end();
      }
    },
  };
}
