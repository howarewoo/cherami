// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { vercelBlobStorage } from "../../src/worker/vercel-blob";
import { storageContract } from "../worker/storage-contract";
import { calls, files, standIn } from "./blob-stand-in";

// No Vercel account: @vercel/blob's calls go to an in-memory private store.
vi.mock("@vercel/blob", () => import("./blob-stand-in"));

beforeEach(() => {
  calls.length = 0;
  standIn.sendLength = true;
});

storageContract("Vercel Blob", async () => ({ storage: vercelBlobStorage() }));

describe("vercelBlobStorage", () => {
  it("keeps every file private, under its own key, and reads it as private", async () => {
    await vercelBlobStorage().put("private-a", new Uint8Array([1]), { contentType: "image/png" });
    await vercelBlobStorage().get("private-a");
    expect(calls).toEqual([
      {
        name: "put",
        target: "private-a",
        options: { access: "private", contentType: "image/png", addRandomSuffix: false, allowOverwrite: true },
      },
      { name: "get", target: "private-a", options: { access: "private" } },
    ]);
  });

  it("reports a download without a Content-Length as an unknown size, never 0", async () => {
    await vercelBlobStorage().put("unsized", new Uint8Array([1, 2, 3]), { contentType: "image/png" });
    standIn.sendLength = false;
    const file = await vercelBlobStorage().get("unsized");
    expect(file?.size).toBeNull();
    expect(new Uint8Array(await new Response(file!.body).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("passes a token when given one, and deletes 1,000 files a request", async () => {
    const keys = Array.from({ length: 2500 }, (_, i) => `batch-${i}`);
    for (const key of keys.slice(-2)) files.set(key, { bytes: new Uint8Array([1]), contentType: "image/png" });
    await vercelBlobStorage({ token: "vercel_blob_rw_test" }).delete(keys);
    expect(calls.map((call) => [(call.target as string[]).length, call.options])).toEqual([
      [1000, { token: "vercel_blob_rw_test" }],
      [1000, { token: "vercel_blob_rw_test" }],
      [500, { token: "vercel_blob_rw_test" }],
    ]);
    expect(files.has("batch-2499")).toBe(false);
  });
});
