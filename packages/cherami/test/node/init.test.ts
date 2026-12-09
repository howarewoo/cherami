// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildBoard } from "../../src/cli/build";
import { DEV_VARS, INIT_PATHS, INIT_SCRIPTS, init, initFiles, type InitOptions } from "../../src/cli/init";

let dir: string;
let logs: string[];
const run = (options: Partial<InitOptions> & { given: InitOptions["given"] }) =>
  init({ cwd: dir, yes: true, force: false, ask: null, log: (m) => logs.push(m), version: "9.9.9", ...options });
const read = (path: string) => readFileSync(join(dir, path), "utf8");

// The Quick start's answers: the files the docs show.
const lantern = { name: "Lantern", appUrl: "http://localhost:8788" };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cherami-init-"));
  logs = [];
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "feedback", scripts: { test: "vitest" } }));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** The code blocks in a docs page, by their title. */
function docBlocks(page: string) {
  const text = readFileSync(new URL(`../../../../apps/landing/content/docs/${page}`, import.meta.url), "utf8");
  return new Map(
    [...text.matchAll(/^```\w+ title="([^"]+)"\n([\s\S]*?)^```$/gm)].map((m) => [
      m[1]!.replace(/^apps\/feedback\//, ""),
      m[2]!,
    ]),
  );
}

describe("cherami init", () => {
  it("writes the Quick start's files from flags alone, with sign-in", async () => {
    const { files } = await run({ given: lantern });
    expect(files).toEqual(INIT_PATHS);
    const config = read("cherami.config.ts");
    expect(config).toContain(`url: "http://localhost:8787",`);
    expect(config).not.toContain("jwksUrl");
    expect(config).not.toContain("issuer");
    expect(config).toContain(`signInUrl: "http://localhost:8788/feedback/sign-in?return_to={returnTo}",`);
    expect(config).not.toContain("adminUserIds");
    expect(read("wrangler.jsonc")).toContain(`"database_name": "lantern-feedback",`);
    const pkg = JSON.parse(read("package.json"));
    expect(pkg).toEqual({ name: "feedback", type: "module", scripts: { test: "vitest", ...INIT_SCRIPTS } });
    expect(INIT_SCRIPTS.deploy).toMatch(/apply DB --remote && wrangler deploy$/);
    const output = logs.join("\n");
    expect(output).toContain("pnpm exec wrangler d1 create lantern-feedback");
    expect(output).toContain("signInHandler");
    expect(output).toContain("pnpm exec wrangler secret put CHERAMI_SECRET");
    // The board's secret is set before the first deploy: a secret-only board can't start without it.
    expect(output.indexOf("wrangler secret put CHERAMI_SECRET")).toBeLessThan(output.indexOf("pnpm run deploy"));
    expect(output).toContain("pnpm add github:woostack-labs/cherami#v9.9.9");
  });

  it("marks every file it writes MIT, not AGPL: the host owns them (LICENSE)", async () => {
    const { files } = await run({ given: lantern });
    for (const path of files) {
      const firstLine = read(path).split("\n")[0];
      expect(`${path}: ${firstLine}`).toMatch(/: (\/\/|#|\/\*|<!--) SPDX-License-Identifier: MIT( \*\/| -->)?$/);
      expect(read(path)).not.toContain("AGPL");
    }
    expect(files).toEqual(INIT_PATHS);
  });

  it("makes a 32-byte secret in .dev.vars, kept out of git and never printed or committed", async () => {
    const { files } = await run({ given: lantern });
    const vars = read(DEV_VARS);
    const secret = /^CHERAMI_SECRET=([\w-]{43})\n$/.exec(vars)?.[1];
    expect(secret).toBeDefined();
    expect(Buffer.from(secret!, "base64url")).toHaveLength(32);
    expect(statSync(join(dir, DEV_VARS)).mode & 0o077).toBe(0);
    expect(logs.join("\n")).not.toContain(secret);
    for (const path of files) expect(read(path)).not.toContain(secret);
    expect(read("package.json")).not.toContain(secret);
    expect(read(".gitignore")).toContain(".dev.vars*");
    // Git agrees: .dev.vars is ignored, the files init writes aren't.
    spawnSync("git", ["init", "-q"], { cwd: dir });
    const ignored = (path: string) => spawnSync("git", ["check-ignore", "-q", path], { cwd: dir }).status === 0;
    expect(ignored(DEV_VARS)).toBe(true);
    expect(files.filter(ignored)).toEqual([]);

    // A second run keeps the secret, and an existing .dev.vars keeps its other lines.
    await run({ given: lantern, force: true });
    expect(read(DEV_VARS)).toBe(vars);
    writeFileSync(join(dir, DEV_VARS), "OTHER=1");
    await run({ given: lantern, force: true });
    expect(read(DEV_VARS)).toMatch(/^OTHER=1\nCHERAMI_SECRET=[\w-]{43}\n$/);
  });

  it("signs in with a key pair instead, given --jwks-url, and makes no secret", async () => {
    await run({ given: { ...lantern, jwksUrl: "http://localhost:8788/.well-known/jwks.json", issuer: "lantern" } });
    const config = read("cherami.config.ts");
    expect(config).toContain(`jwksUrl: "http://localhost:8788/.well-known/jwks.json",`);
    expect(config).toContain(`issuer: "lantern",`);
    expect(existsSync(join(dir, DEV_VARS))).toBe(false);
    expect(logs.join("\n")).toContain("publicJwks");
    expect(logs.join("\n")).not.toContain("CHERAMI_SECRET");
    await expect(run({ given: { ...lantern, jwksUrl: "nope" }, force: true })).rejects.toThrow("--jwks-url must be");
  });

  it("writes exactly the files the docs show", () => {
    const reference = docBlocks("reference/cli.mdx");
    const quickStart = docBlocks("quick-start.mdx");
    const signIn = initFiles({
      url: "http://localhost:8787",
      ...lantern,
      signIn: {
        jwksUrl: null,
        issuer: null,
        signInUrl: "http://localhost:8788/feedback/sign-in?return_to={returnTo}",
        adminUserIds: [],
      },
    });
    for (const [path, text] of Object.entries(signIn)) {
      expect(reference.get(path), `reference/cli.mdx: ${path}`).toBe(text);
    }
    // The Quick start shows the config and the theme.
    expect(quickStart.get("cherami.config.ts")).toBe(signIn["cherami.config.ts"]);
    expect(quickStart.get("theme.css")).toBe(signIn["theme.css"]);
    const readOnly = initFiles({ url: "http://localhost:8787", ...lantern, signIn: null });
    expect(reference.get("cherami.config.ts (--no-sign-in)")).toBe(readOnly["cherami.config.ts"]);
    expect(reference.get("package.json (scripts)")).toBe(
      Object.entries(INIT_SCRIPTS)
        .map(([name, command]) => JSON.stringify(name) + ": " + JSON.stringify(command))
        .join(",\n") + "\n",
    );
  });

  it("writes configs that cherami build accepts, with and without sign-in", async () => {
    // Let the config's `cherami/config` import resolve to this package.
    mkdirSync(join(dir, "node_modules"));
    symlinkSync(fileURLToPath(new URL("../..", import.meta.url)), join(dir, "node_modules", "cherami"), "dir");
    mkdirSync(join(dir, "prebuilt"));
    writeFileSync(join(dir, "prebuilt", "index.html"), "<!doctype html>");
    await run({ given: { ...lantern, admins: ["user_1,user_2"] } });
    expect(read("cherami.config.ts")).toContain(`adminUserIds: ["user_1", "user_2"],`);
    const build = () =>
      buildBoard({
        configPath: join(dir, "cherami.config.ts"),
        outDir: join(dir, "dist/client"),
        clientDir: join(dir, "prebuilt"),
      });
    expect((await build()).files.sort()).toEqual(["/brand/logo.svg", "/brand/theme.css"]);

    // Node caches modules by URL, so the read-only board goes in its own folder.
    const readOnly = join(dir, "read-only");
    mkdirSync(readOnly);
    writeFileSync(join(readOnly, "package.json"), "{}");
    await init({
      cwd: readOnly,
      given: {
        name: "Lantern",
        origin: "https://feedback.lantern.example",
        appUrl: "https://lantern.example",
        signIn: false,
      },
      yes: false,
      force: false,
      ask: null,
      log: () => {},
      version: "9.9.9",
    });
    const config = readFileSync(join(readOnly, "cherami.config.ts"), "utf8");
    expect(config).not.toContain("host: {");
    expect(config).toContain(`url: "https://feedback.lantern.example",`);
    const result = await buildBoard({
      configPath: join(readOnly, "cherami.config.ts"),
      outDir: join(readOnly, "dist/client"),
      clientDir: join(dir, "prebuilt"),
    });
    expect(result.files.sort()).toEqual(["/brand/logo.svg", "/brand/theme.css"]);
  });

  it("refuses to overwrite anything without --force", async () => {
    writeFileSync(join(dir, "theme.css"), "mine");
    writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
    await expect(run({ given: lantern })).rejects.toThrow(
      /these already exist, so nothing was written:\n {2}theme\.css\n {2}package\.json "scripts\.dev"\n.*--force/,
    );
    expect(read("theme.css")).toBe("mine");
    expect(existsSync(join(dir, "cherami.config.ts"))).toBe(false);
    expect(JSON.parse(read("package.json")).scripts.dev).toBe("vite");

    // Interactively, it stops before the first question.
    const asked: string[] = [];
    await expect(run({ given: {}, yes: false, ask: async (question) => (asked.push(question), "x") })).rejects.toThrow(
      "these already exist",
    );
    expect(asked).toEqual([]);

    await run({ given: lantern, force: true });
    expect(read("theme.css")).toContain("--ca-color-accent");
    expect(JSON.parse(read("package.json")).scripts.dev).toBe(INIT_SCRIPTS.dev);
  });

  it("names the missing answers instead of waiting when there's no terminal", async () => {
    await expect(run({ given: {}, yes: false })).rejects.toThrow(
      "no terminal to ask in, so pass the answers as flags: --name, --url, --app-url, --sign-in or --no-sign-in",
    );
    await expect(run({ given: { name: "Lantern" } })).rejects.toThrow("--app-url has no default");
    await expect(run({ given: { ...lantern, signIn: true }, yes: false })).rejects.toThrow(
      "flags: --url, --sign-in-url, --admin",
    );
    await expect(run({ given: { ...lantern, url: "feedback.lantern.example" } })).rejects.toThrow(
      "--url must be an http(s) URL",
    );
    await expect(run({ given: { ...lantern, url: "https://lantern.example/a/../feedback" } })).rejects.toThrow(
      'cherami init: `--url` has a ".." path segment',
    );
    for (const [url, character] of [
      ["https://lantern.example/a;b", '";"'],
      ["https://lantern.example/feedback*", '"*"'],
      ["https://lantern.example/a,b", '","'],
      ["https://lantern.example/a b", "a space"],
      ["https://lantern.example/a%20b", '"%"'],
    ]) {
      await expect(run({ given: { ...lantern, url } })).rejects.toThrow(
        `cherami init: \`--url\` has ${character} in its path`,
      );
    }
    await expect(run({ given: { ...lantern, url: "https://lantern.example/./feedback" } })).rejects.toThrow(
      'cherami init: `--url` has a "." path segment',
    );
    await expect(run({ given: { ...lantern, url: "https://a.example", origin: "https://b.example" } })).rejects.toThrow(
      "pass --url or --origin, not both",
    );
    await expect(run({ given: { ...lantern, signInUrl: "https://lantern.example/sign-in" } })).rejects.toThrow(
      "must contain {returnTo}",
    );
    expect(existsSync(join(dir, "wrangler.jsonc"))).toBe(false);
  });

  it("writes the route for the board's address: a Custom Domain, or zone routes for a path", async () => {
    await run({ given: lantern });
    expect(read("wrangler.jsonc")).not.toContain('"routes"');
    expect(logs.join("\n")).toContain('{ "pattern": "example.com/feedback/*", "zone_name": "example.com" },');

    logs = [];
    await run({ given: { ...lantern, url: "https://feedback.lantern.example/" }, force: true });
    expect(read("wrangler.jsonc")).toContain(
      '  "routes": [\n    { "pattern": "feedback.lantern.example", "custom_domain": true },\n  ],\n}\n',
    );
    expect(read("cherami.config.ts")).toContain(`url: "https://feedback.lantern.example",`);

    logs = [];
    await run({ given: { ...lantern, url: "https://www.lantern.example/feedback" }, force: true });
    expect(read("wrangler.jsonc")).toContain(
      [
        '  "routes": [',
        '    { "pattern": "www.lantern.example/feedback", "zone_name": "lantern.example" },',
        '    { "pattern": "www.lantern.example/feedback/*", "zone_name": "lantern.example" },',
        "  ],",
      ].join("\n"),
    );
    expect(read("cherami.config.ts")).toContain(`url: "https://www.lantern.example/feedback",`);
    const output = logs.join("\n");
    expect(output).toContain(`boardUrl: "https://www.lantern.example/feedback",`);
    expect(output).toContain("wrangler.jsonc routes www.lantern.example/feedback and everything under it");

    // --origin, the earlier name, still sets the address.
    await run({ given: { ...lantern, origin: "https://feedback.lantern.example" }, force: true });
    expect(read("cherami.config.ts")).toContain(`url: "https://feedback.lantern.example",`);
  });

  it("takes any non-empty issuer, as host.issuer does", async () => {
    await expect(run({ given: { ...lantern, issuer: " " } })).rejects.toThrow("--issuer can't be empty");
    await run({ given: { ...lantern, issuer: "lantern" } });
    expect(read("cherami.config.ts")).toContain(`issuer: "lantern",`);
  });

  it("asks for each answer not given, offering the defaults", async () => {
    const asked: string[] = [];
    const replies = ["Lantern", "", "https://lantern.example", "no"];
    await run({
      given: {},
      yes: false,
      ask: async (question, fallback) => {
        asked.push(`${question} [${fallback ?? ""}]`);
        return replies.shift()!;
      },
    });
    expect(asked).toEqual([
      "Your app's name, shown in the board's header []",
      "The board's address: its own host (https://feedback.example.com) or a path on your site (https://example.com/feedback) [http://localhost:8787]",
      "Your app's address, for the back link and sign-in []",
      "Do people sign in through your app to post and vote? (yes/no) [yes]",
    ]);
    expect(read("cherami.config.ts")).toContain(`url: "http://localhost:8787",`);
    expect(read("cherami.config.ts")).toContain("No host: a read-only board.");
  });
});
