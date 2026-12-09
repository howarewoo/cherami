// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LOCAL_SITE_ORIGIN, readOrigins } from "../origins.ts";

describe("origins", () => {
  it("defaults the site to a local host", () => {
    assert.deepEqual(readOrigins({}), { site: LOCAL_SITE_ORIGIN });
  });

  it("reads the site's origin from config", () => {
    assert.deepEqual(readOrigins({ SITE_ORIGIN: "https://a.workers.dev" }), { site: "https://a.workers.dev" });
  });

  it("fails without SITE_ORIGIN in Workers Builds, saying where to set it", () => {
    for (const SITE_ORIGIN of [undefined, ""]) {
      assert.throws(
        () => readOrigins({ SITE_ORIGIN, WORKERS_CI: "1" }),
        /SITE_ORIGIN is not set.*Variables and secrets/,
      );
    }
    assert.deepEqual(readOrigins({ SITE_ORIGIN: "https://a.workers.dev", WORKERS_CI: "1" }), {
      site: "https://a.workers.dev",
    });
  });

  it("rejects paths, trailing slashes and other schemes", () => {
    assert.throws(() => readOrigins({ SITE_ORIGIN: "https://a.example/docs" }), /no path/);
    assert.throws(() => readOrigins({ SITE_ORIGIN: "https://a.example/" }), /trailing slash/);
    assert.throws(() => readOrigins({ SITE_ORIGIN: "ftp://a.example" }));
  });
});
