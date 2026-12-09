// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { env } from "cloudflare:test";
import { generateKeyPair, type CryptoKey, type JSONWebKeySet } from "jose";
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import example from "../../../../examples/demo-host/cherami.config";
import { resolveConfig } from "../../src/config/resolve";
import type { CheramiConfig } from "../../src/config/types";
import { handoffRedirect, mintHandoffToken, publicJwks } from "../../src/host";
import { InvalidHandoff, SignInUnavailable } from "../../src/worker/auth";
import { loadBoard, type Adapters } from "../../src/worker/board";
import { createWorker } from "../../src/worker/factory";
import { jwtAuth, verifyHandoff } from "../../src/worker/handoff";
import { clearJwksCache } from "../../src/worker/jwks";
import keyPair from "../fixtures/key-pair-config";

// The example host, Lantern, running the board inside its own Worker: the board on
// feedback.lantern.test and the app on lantern.test, one Worker dispatching by hostname. The app
// gives the board its public keys in-process, so there is no JWKS URL to fetch.
const APP = "https://lantern.test";
const ORIGIN = "https://feedback.lantern.test";
const { jwksUrl: _jwksUrl, ...host } = example.host!;
const config: CheramiConfig = {
  ...example,
  origin: ORIGIN,
  host: { ...host, issuer: APP, signInUrl: `${APP}/sign-in?return_to={returnTo}` },
};
const board = resolveConfig(config);
const STATE = "tab-state-1";

interface Signer {
  privateKey: CryptoKey;
  kid: string;
  alg: string;
}
async function makeSigner(kid: string): Promise<Signer> {
  const { privateKey } = await generateKeyPair("ES256", { extractable: true });
  return { privateKey, kid, alg: "ES256" };
}
const jwksOf = (signers: Signer[]) => publicJwks(signers.map((s) => ({ key: s.privateKey, kid: s.kid, alg: s.alg })));

let keyA: Signer;
let keyB: Signer;
let published: Signer[];
let failing: boolean;
const keys = vi.fn<() => Promise<JSONWebKeySet>>(async () => {
  if (failing) throw new Error("the key store is down");
  return jwksOf(published);
});

beforeEach(async () => {
  keyA ??= await makeSigner("lantern-a");
  keyB ??= await makeSigner("lantern-b");
  published = [keyA];
  failing = false;
  keys.mockClear();
  await clearJwksCache({ id: ORIGIN, keys });
  // Nothing on the network: a fetch here would be the board fetching its own Worker's domain.
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no fetch expected"));
});
afterEach(() => vi.restoreAllMocks());

const mint = (key: Signer = keyA) =>
  mintHandoffToken({
    boardOrigin: ORIGIN,
    issuer: APP,
    user: { id: "lantern-maya", name: "Maya R." },
    state: STATE,
    key,
  });
const verify = async (token: string, now = Date.now()) =>
  verifyHandoff(token, { origin: ORIGIN, host: board.host!, keys, now });

describe("jwtAuth with an in-process key source", () => {
  it("verifies with the keys it's given, caches them, and never fetches", async () => {
    await expect(verify(await mint())).resolves.toMatchObject({ user: { hostUserId: "lantern-maya" } });
    await verify(await mint());
    expect(keys).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("reloads the source for an unknown key ID, at most every 30 seconds", async () => {
    const now = Date.now();
    await verify(await mint(), now);
    published = [keyA, keyB];
    await expect(verify(await mint(keyB), now)).resolves.toMatchObject({ state: STATE });
    expect(keys).toHaveBeenCalledTimes(2);
    const unknown = await mint(await makeSigner("lantern-c"));
    await expect(verify(unknown, now + 1000)).rejects.toBeInstanceOf(InvalidHandoff);
    expect(keys).toHaveBeenCalledTimes(2);
  });

  it("treats a failing source like an unreachable JWKS URL", async () => {
    failing = true;
    await expect(verify(await mint())).rejects.toBeInstanceOf(SignInUnavailable);
    keys.mockResolvedValueOnce({ nope: true } as unknown as JSONWebKeySet);
    failing = false;
    await expect(verify(await mint())).rejects.toBeInstanceOf(SignInUnavailable);
    // Once loaded, the keys keep working while the source is down.
    await verify(await mint());
    failing = true;
    await expect(verify(await mint(keyB))).rejects.toBeInstanceOf(InvalidHandoff);
    await expect(verify(await mint())).resolves.toMatchObject({ state: STATE });
  });

  it("needs `host.jwksUrl` when the built-in sign-in has no keys", () => {
    const inputs = () => ({ database: {} as never, assets: { fetch: async () => new Response() } });
    expect(() => loadBoard(inputs, new Request(ORIGIN), board)).toThrow(/`host.jwksUrl` is missing/);
    expect(() => jwtAuth({ origin: ORIGIN, host: board.host! })).toThrow(/`host.jwksUrl` is missing/);
  });

  it("keeps the call shape hosts used before `keys`", () => {
    // Type-level: an adapter factory that passes the resolved config, with no `keys`, compiles unchanged.
    expectTypeOf(jwtAuth).toBeCallableWith({ origin: ORIGIN, host: resolveConfig(keyPair).host! });
    const factory: Adapters["auth"] = (_env, resolved) => jwtAuth({ origin: resolved.origin!, host: resolved.host! });
    expect(factory({} as never, resolveConfig(keyPair))).toMatchObject({ isAdmin: expect.any(Function) });
  });
});

describe("a host Worker mounting the board by hostname", () => {
  const boardWorker = createWorker(config, {
    auth: (_env, resolved) => jwtAuth({ origin: resolved.origin!, host: resolved.host!, keys }),
  });
  // Lantern's single Worker: the board's hostname goes to the board, the rest is the app.
  const lantern: ExportedHandler<typeof env> = {
    async fetch(request, workerEnv, ctx) {
      const url = new URL(request.url);
      if (url.hostname === new URL(ORIGIN).hostname) return boardWorker.fetch!(request, workerEnv, ctx);
      if (url.pathname === "/sign-in") {
        const location = await handoffRedirect({
          boardOrigin: ORIGIN,
          issuer: APP,
          user: { id: "lantern-maya", name: "Maya R." },
          key: keyA,
          returnTo: url.searchParams.get("return_to"),
        });
        return location ? Response.redirect(location, 302) : new Response("bad return URL", { status: 400 });
      }
      return new Response("Lantern");
    },
  };
  const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
  const send = (request: Request) => lantern.fetch!(request as never, env, ctx);

  beforeEach(async () => {
    await env.DB.batch(
      ["moderation_events", "votes", "posts", "sessions", "handoff_tokens", "rate_limits", "users"].map((t) =>
        env.DB.prepare(`DELETE FROM ${t}`),
      ),
    );
  });

  it("signs in with keys passed in-process, without the board fetching anything", async () => {
    const returnTo = `${ORIGIN}/?cherami_state=${STATE}`;
    const redirect = await send(new Request(`${APP}/sign-in?return_to=${encodeURIComponent(returnTo)}`));
    expect(redirect.status).toBe(302);
    const token = new URL(redirect.headers.get("location")!).hash.replace("#token=", "");
    const session = await send(
      new Request(`${ORIGIN}/api/session`, {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ token, state: STATE }),
      }),
    );
    expect(session.status).toBe(200);
    expect(await session.json()).toEqual({ viewer: { displayName: "Maya R.", admin: false } });
    const cookie = (session.headers.get("set-cookie") ?? "").split(";")[0]!;
    const viewer = await send(new Request(`${ORIGIN}/api/session`, { headers: { cookie } }));
    expect(await viewer.json()).toEqual({ viewer: { displayName: "Maya R.", admin: false } });
    expect(await (await send(new Request(`${APP}/`))).text()).toBe("Lantern");
    expect(keys).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
