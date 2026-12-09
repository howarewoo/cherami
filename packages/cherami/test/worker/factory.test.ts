// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import example from "../../../../examples/demo-host/cherami.config";
import { createWorker } from "../../src/worker/factory";

const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;

describe("createWorker", () => {
  it("serves a board from the host's config", async () => {
    const worker = createWorker(example);
    // The example signs in with the shared secret, a binding like DB.
    const withSecret = { ...env, CHERAMI_SECRET: "a-test-secret-of-at-least-32-bytes!" };
    const response = await worker.fetch!(new Request(`${example.origin}/api/posts`) as never, withSecret, ctx);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ posts: expect.any(Array) });
  });

  it("checks the config when the Worker starts", () => {
    const { origin: _origin, ...withoutOrigin } = example;
    expect(() => createWorker(withoutOrigin)).toThrow(/needs `url`/);
  });
});
