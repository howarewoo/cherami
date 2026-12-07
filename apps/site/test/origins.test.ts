import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LOCAL_SITE_ORIGIN, readOrigins } from "../origins.ts";

describe("origins", () => {
  it("defaults the site to a local host and leaves the app host unset", () => {
    assert.deepEqual(readOrigins({}), { site: LOCAL_SITE_ORIGIN, app: null });
  });

  it("reads both origins from config", () => {
    assert.deepEqual(readOrigins({ SITE_ORIGIN: "https://a.workers.dev/", APP_ORIGIN: "https://b.example" }), {
      site: "https://a.workers.dev",
      app: "https://b.example",
    });
  });

  it("rejects paths, other schemes and a shared host", () => {
    assert.throws(() => readOrigins({ SITE_ORIGIN: "https://a.example/docs" }), /no path/);
    assert.throws(() => readOrigins({ SITE_ORIGIN: "ftp://a.example" }));
    assert.throws(
      () => readOrigins({ SITE_ORIGIN: "https://a.example", APP_ORIGIN: "https://a.example" }),
      /different/,
    );
  });
});
