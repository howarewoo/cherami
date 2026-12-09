// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildBoard } from "../../src/cli/build";

let dir: string;
const write = (path: string, text: string) => {
  mkdirSync(join(dir, path, ".."), { recursive: true });
  writeFileSync(join(dir, path), text);
};
// Each config gets its own file name: Node caches modules by URL.
let configs = 0;
let configPath = "";
const config = (body: string) => {
  configPath = join(dir, `cherami.config.${++configs}.mjs`);
  writeFileSync(configPath, `export default ${body};`);
};
const build = () => buildBoard({ configPath, outDir: join(dir, "dist/client"), clientDir: join(dir, "prebuilt") });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cherami-build-"));
  write("prebuilt/index.html", "<!doctype html>");
  write("prebuilt/assets/app.js", "");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("cherami build", () => {
  it("copies the prebuilt UI and the host's brand files under brand/", async () => {
    write("brand/logo.svg", "<svg/>");
    write("brand/logo-dark.svg", "<svg/>");
    write("theme.css", ":root{}");
    write("fonts/lantern-sans.woff2", "font");
    config(`{ name: "Lantern", logo: { src: "./brand/logo.svg", srcDark: "./brand/logo-dark.svg" }, theme: "./theme.css",
      favicon: "https://lantern.example/favicon.ico", files: ["./fonts/lantern-sans.woff2"] }`);
    const result = await build();
    expect(result.files.sort()).toEqual([
      "/brand/lantern-sans.woff2",
      "/brand/logo-dark.svg",
      "/brand/logo.svg",
      "/brand/theme.css",
    ]);
    expect(readFileSync(join(dir, "dist/client/index.html"), "utf8")).toBe("<!doctype html>");
    expect(readFileSync(join(dir, "dist/client/brand/lantern-sans.woff2"), "utf8")).toBe("font");
    expect(existsSync(join(dir, "dist/client/assets/app.js"))).toBe(true);
  });

  it("fails for a missing brand file, a clash of names, or a bad config", async () => {
    config(`{ name: "Lantern", theme: "./theme.css" }`);
    await expect(build()).rejects.toThrow(/brand file not found: theme\.css/);
    write("a/logo.svg", "");
    write("b/logo.svg", "");
    config(`{ name: "Lantern", logo: { src: "./a/logo.svg" }, files: ["./b/logo.svg"] }`);
    await expect(build()).rejects.toThrow(/share the name logo\.svg/);
    config(`{ name: "Lantern", host: { jwksUrl: "https://x.example/jwks", signInUrl: "https://x.example/" } }`);
    await expect(build()).rejects.toThrow(/needs `url`/);
  });
});
