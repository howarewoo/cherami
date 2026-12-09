// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { nodeAssets } from "../../src/node/assets";

// Counts every file nodeAssets reads into memory.
const reads = vi.hoisted(() => [] as string[]);
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return { ...fs, readFile: (path: string) => (reads.push(path), fs.readFile(path)) };
});

const dir = mkdtempSync(join(tmpdir(), "cherami-assets-cache-"));
mkdirSync(join(dir, "brand"));
writeFileSync(join(dir, "index.html"), "<!doctype html>");
writeFileSync(join(dir, "brand/logo.svg"), "<svg/>");
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("nodeAssets' memory", () => {
  it("keeps one copy of each file from the build, whatever path a request uses", async () => {
    const assets = nodeAssets(dir);
    const get = async (path: string) => {
      const response = await assets.fetch(new Request(`http://localhost${path}`));
      await response.arrayBuffer();
      return response;
    };
    const variants = [
      "/brand/logo.svg",
      "/brand//logo.svg",
      "/brand%2flogo.svg",
      "//brand///logo.svg",
      "/brand/./logo.svg",
    ];
    for (let i = 0; i < 50; i++) for (const variant of variants) await get(variant);
    for (let i = 0; i < 200; i++) await get(`/missing-${i}.js`);
    expect((await get("/brand/logo.svg")).headers.get("content-type")).toBe("image/svg+xml");
    expect((await get("/brand%2flogo.svg")).headers.get("location")).toBe("/brand/logo.svg");
    // Unknown paths get the app's index.html; nothing else is ever read.
    expect(reads.map((path) => path.slice(dir.length)).sort()).toEqual(["/brand/logo.svg", "/index.html"]);
  });

  it("says when the build output is missing", () => {
    expect(() => nodeAssets(join(dir, "nope"))).toThrow(/run cherami build first/);
  });
});
