// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { describe, expect, it, vi } from "vitest";
import { publicConfig, resolveConfig } from "../../src/config/resolve";
import type { CheramiConfig } from "../../src/config/types";
import type { Database } from "../../src/worker/database";
import { renderShell } from "../../src/worker/html";

const host = {
  jwksUrl: "https://app.example.com/.well-known/jwks.json",
  signInUrl: "https://app.example.com/sign-in?next={returnTo}",
  adminUserIds: ["u1"],
};
const base: CheramiConfig = { name: "Acme", origin: "https://feedback.example.com/", host };

describe("host sign-in config", () => {
  it("resolves the verification settings and sends only the sign-in link to the browser", () => {
    const board = resolveConfig(base);
    expect(board.host).toEqual({
      jwksUrl: host.jwksUrl,
      issuer: null,
      algorithms: ["RS256", "ES256"],
      adminUserIds: ["u1"],
    });
    expect(board.signIn).toEqual({ appName: "Acme", url: host.signInUrl, origin: "https://feedback.example.com" });
    const sent = publicConfig(board) as unknown as Record<string, unknown>;
    expect(sent).not.toHaveProperty("host");
    expect(JSON.stringify(sent)).not.toContain("jwks");
    expect(JSON.stringify(sent)).not.toContain("u1");
  });

  it("leaves out the JWKS URL for a host that passes its keys in-process", () => {
    const { jwksUrl: _jwksUrl, ...inProcess } = host;
    expect(resolveConfig({ ...base, host: inProcess }).host?.jwksUrl).toBeNull();
  });

  it("sends automatic sign-in to the browser only when host.autoSignIn is on", () => {
    expect(resolveConfig({ ...base, host: { ...host, autoSignIn: true } }).signIn?.auto).toBe(true);
    expect(resolveConfig({ ...base, host: { ...host, autoSignIn: false } }).signIn).not.toHaveProperty("auto");
    expect(resolveConfig(base).signIn).not.toHaveProperty("auto");
  });

  it("serves the same page, byte for byte, with host.autoSignIn off as without it", async () => {
    const shell =
      '<!doctype html><html lang="en"><head><title>x</title></head><body><div id="root"></div></body></html>';
    const page = async (config: CheramiConfig) =>
      renderShell(new Response(shell, { headers: { "content-type": "text/html" } }), resolveConfig(config)).text();
    const before = await page(base);
    expect(await page({ ...base, host: { ...host, autoSignIn: false } })).toBe(before);
    expect(await page({ ...base, host: { ...host, autoSignIn: true } })).not.toBe(before);
  });

  it("uses the host's own name when given", () => {
    expect(resolveConfig({ ...base, host: { ...host, name: "Acme App" } }).signIn?.appName).toBe("Acme App");
  });

  it("is read-only without a host", () => {
    const { host: _host, ...readOnly } = base;
    expect(resolveConfig(readOnly)).toMatchObject({ host: null, signIn: null });
  });

  it("rejects configs that can't sign anyone in safely", () => {
    const { origin: _origin, ...noOrigin } = base;
    expect(() => resolveConfig(noOrigin)).toThrow(/needs `url`/);
    expect(() => resolveConfig({ ...base, host: { ...host, signInUrl: "https://app.example.com/sign-in" } })).toThrow(
      /returnTo/,
    );
    expect(() => resolveConfig({ ...base, host: { ...host, jwksUrl: "not a url" } })).toThrow(/jwksUrl/);
    expect(() => resolveConfig({ ...base, host: { ...host, algorithms: ["HS256"] } })).toThrow(/public-key/);
    expect(() => resolveConfig({ ...base, host: { ...host, algorithms: ["none"] } })).toThrow(/public-key/);
  });
});

describe("the deprecated poweredBy options", () => {
  it("are ignored: the labels keep no poweredBy, and the browser gets no switch", () => {
    const board = resolveConfig({ name: "Acme", poweredBy: false, labels: { poweredBy: "", sortTop: "Most wanted" } });
    expect(board.ignored).toEqual(["poweredBy", "labels.poweredBy"]);
    expect(board.labels).not.toHaveProperty("poweredBy");
    expect(board.labels.sortTop).toBe("Most wanted");
    const sent = publicConfig(board) as unknown as Record<string, unknown>;
    expect(sent).not.toHaveProperty("poweredBy");
    expect(sent).not.toHaveProperty("ignored");
    expect(resolveConfig({ name: "Acme" })).not.toHaveProperty("ignored");
  });

  it("make loadBoard warn once that they do nothing", async () => {
    const { loadBoard } = await import("../../src/worker/board");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const config = resolveConfig({ name: "Acme", poweredBy: false, labels: { poweredBy: "" } });
    const inputs = () => ({ database: {} as Database, auth: null, assets: { fetch: async () => new Response() } });
    const request = new Request("https://feedback.example.com/");
    loadBoard(inputs, request, config);
    loadBoard(inputs, request, config);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toBe(
      'cherami: `poweredBy` and `labels.poweredBy` no longer do anything and can be removed: every page shows the "Powered by Cher Ami" notice, which the license requires',
    );
    warn.mockRestore();
  });
});
