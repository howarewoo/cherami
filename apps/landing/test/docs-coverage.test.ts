// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// The docs must name every config field and every sign-in failure message the code has, with the
// same wording. These tests read the package's source, so a new field or message fails until the
// docs mention it. (Labels and theme variables are generated into the docs, so they need no check.)
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, it } from "node:test";
import { DEFAULT_LABELS } from "../../../packages/cherami/src/config/defaults.ts";
import { withCurrentVersion } from "../build/install-version.ts";

const pkg = (path: string) => readFileSync(new URL(`../../../packages/cherami/src/${path}`, import.meta.url), "utf8");
const docsDir = new URL("../content/docs/", import.meta.url);
const doc = (path: string) => readFileSync(new URL(path, docsDir), "utf8");

// Compare text, not markup: no code backticks, MDX's escaped braces as braces, straight apostrophes.
const plain = (text: string) =>
  text
    .replace(/`/g, "")
    .replace(/\\([{}])/g, "$1")
    .replace(/’/g, "'");
const allDocs = plain(
  readdirSync(docsDir, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".mdx"))
    .map(doc)
    .join("\n"),
);

/** The fields of an interface in config/types.ts, by name. */
function fields(source: string, name: string) {
  const body = new RegExp(`export interface ${name}[^{]*\\{([\\s\\S]*?)\\n\\}`).exec(source)?.[1];
  assert.ok(body, `no interface ${name}`);
  return [...body.matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]!);
}

/** The literal messages passed to `new <Error>(…)` in a source file. Template parts become null. */
function thrown(source: string, errors = "\\w*Error|InvalidHandoff") {
  return [...source.matchAll(new RegExp(`new (?:${errors})\\(\\s*(["\`])((?:\\\\.|(?!\\1)[^\\\\])*)\\1`, "g"))].map(
    (m) => m[2]!.replace(/\\(.)/g, "$1"),
  );
}

/** Whether the docs hold a message: every literal part of it, in order of length, with `${…}` as a gap. */
function documented(message: string) {
  const parts = plain(message)
    .split(/\$\{[^}]*\}/)
    .map((part) => part.trim())
    .filter((part) => part.length > 3);
  return parts.every((part) => allDocs.includes(part));
}

describe("docs coverage", () => {
  it("lists every config field in the configuration reference", () => {
    const types = pkg("config/types.ts");
    const reference = plain(doc("reference/configuration.mdx"));
    const names = [
      ...fields(types, "CheramiConfig"),
      ...fields(types, "HostConfig").map((f) => `host.${f}`),
      ...fields(types, "BrandAsset").map((f) => `logo.${f}`),
      "logo.alt",
      "backLink.label",
      "backLink.href",
      ...fields(types, "NewPostNote").map((f) => `newPostNote.${f}`),
      "newPostNote.link.label",
      "newPostNote.link.href",
      ...fields(types, "WebhookConfig").map((f) => `webhooks[].${f}`),
    ];
    assert.ok(names.length > 20);
    const missing = names.filter(
      (name) => !new RegExp(`\\| ${name.replace(/[.[\]]/g, "\\$&")}\\s+\\|`).test(reference),
    );
    assert.deepEqual(missing, [], "config fields without a row in reference/configuration.mdx");
  });

  it("quotes every sign-in and admin notice the board shows", () => {
    const keys = [...pkg("web/components/SignInNotice.tsx").matchAll(/labels\.(\w+(?:Title|Body))/g)].map((m) => m[1]!);
    assert.ok(keys.includes("signInAgainTitle") && keys.includes("signInUnavailableBody"));
    const labels = DEFAULT_LABELS as unknown as Record<string, string>;
    const missing = keys.filter((key) => !documented(labels[key]!));
    assert.deepEqual(missing, [], "notices missing from the docs");
  });

  it("names every sign-in failure the Worker logs or throws", () => {
    const logged = [...pkg("worker/app.ts").matchAll(/console\.(?:warn|error)\("(cherami: [^"]*)"/g)]
      .map((m) => m[1]!)
      .filter((message) => /handoff|sign-in/.test(message))
      .flatMap((message) => message.split(/(?<=handoff token:) /));
    // A refused token's line is its kind's prefix and the reason: `refuse("…")` or a thrown InvalidHandoff.
    const prefixes = [...pkg("worker/app.ts").matchAll(/"(cherami: rejected \w+ token:)"/g)].map((m) => m[1]!);
    assert.deepEqual(prefixes, ["cherami: rejected handoff token:", "cherami: rejected launch token:"]);
    const refusals = [...pkg("worker/app.ts").matchAll(/refuse\("([^"]*)"\)/g)].map((m) => m[1]!);
    const messages = [
      ...logged,
      ...prefixes,
      ...refusals,
      ...thrown(pkg("worker/app.ts"), "InvalidHandoff"),
      ...thrown(pkg("worker/handoff.ts"), "InvalidHandoff"),
    ];
    assert.ok(messages.includes("cherami: sign-in unavailable") && messages.includes("already used"));
    assert.deepEqual(
      messages.filter((m) => !documented(m)),
      [],
      "sign-in failures missing from the docs",
    );
  });

  it("names every error the config, cherami build, cherami migrate and cherami/host throw", () => {
    const messages = [
      ...thrown(pkg("config/resolve.ts")),
      ...thrown(pkg("cli/build.ts")),
      ...thrown(pkg("cli/migrate.ts")),
      ...thrown(pkg("cli/brand-assets.ts")),
      ...thrown(pkg("host/index.ts")),
      ...thrown(pkg("host/webhook.ts")),
      ...thrown(pkg("worker/webhooks.ts")),
    ];
    assert.ok(messages.length >= 15);
    assert.deepEqual(
      messages.filter((m) => !documented(m)),
      [],
      "errors missing from the docs",
    );
  });

  it("has a troubleshooting row for every problem cherami check reports", () => {
    const problems = [...pkg("cli/check.ts").matchAll(/^ {4}problem: "([^"]*)",$/gm)].map((m) => m[1]!);
    assert.ok(problems.includes("Wrong audience: the board expects tokens for another address"));
    const guide = plain(doc("guides/sign-in.mdx"));
    const rows = problems.filter((problem) => !guide.includes(`| ${problem} `));
    assert.deepEqual(rows, [], "cherami check problems without a row in the sign-in guide's troubleshooting");
  });

  it("has the auth adapter guide require every check the built-in adapter makes", () => {
    const handoff = pkg("worker/handoff.ts");
    assert.match(handoff, /audience: audienceOf\(options\)/);
    const claims = /requiredClaims: \[([^\]]*)\]/.exec(handoff)?.[1]?.match(/\w+/g) ?? ([] as string[]);
    assert.ok(claims.includes("nonce"));
    const guide = doc("guides/auth-adapter.mdx");
    const missing = ["aud", ...claims].filter((claim) => !guide.includes(`\`${claim}\``));
    assert.deepEqual(missing, [], "claims the auth adapter guide doesn't name");
    // The rule must be in the prose, not only in a code sample's comment.
    const prose = plain(guide.replace(/^```[^\n]*\n[\s\S]*?^```$/gm, ""));
    assert.match(prose, /throw InvalidHandoff unless the audience is exactly this board's address/);
  });

  it("shows the Vercel guide's vercel.json exactly as examples/vercel-host builds with it", () => {
    const shown = /```json title="apps\/feedback\/vercel.json"\n([\s\S]*?)\n```/.exec(doc("guides/vercel.mdx"))?.[1];
    assert.ok(shown, "no vercel.json in guides/vercel.mdx");
    const example = readFileSync(new URL("../../../examples/vercel-host/vercel.json", import.meta.url), "utf8");
    assert.deepEqual(JSON.parse(shown), JSON.parse(example));
  });

  it("writes install lines that the build sets to the package version", () => {
    const { version } = JSON.parse(
      readFileSync(new URL("../../../packages/cherami/package.json", import.meta.url), "utf8"),
    );
    const lines = allDocs.match(/github:woostack-labs\/cherami#v\d+\.\d+\.\d+/g) ?? [];
    assert.ok(lines.length >= 3);
    assert.deepEqual([...new Set(lines.map(withCurrentVersion))], [`github:woostack-labs/cherami#v${version}`]);
  });
});
