// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { env } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import example from "../../../../examples/demo-host/cherami.config";
import type { CheramiConfig } from "../../src/config/types";
import { createLaunchUrl, LAUNCH_TOKEN_TYPE, mintHandoffToken, type HostUser } from "../../src/host";
import { createWorker } from "../../src/worker/factory";
import { clearJwksCache } from "../../src/worker/jwks";
import keyPair from "../fixtures/key-pair-config";

// Launch links (#51): an app's server mints a launch token with createLaunchUrl, and the board
// exchanges it for a session at POST /api/session/launch. A launch token is its own kind (its `typ`
// header): it's refused as a handoff token, and a handoff token is refused as one, with the shared
// secret and with a key pair. It's for this board's address only, lives 60 seconds at most, and
// works once.
const ORIGIN = example.origin!;
const SECRET = "lantern-test-secret-0123456789-abcdefghij";
const STATE = "tab-state-1";
const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
const bytes = (text: string) => new TextEncoder().encode(text);
const user: HostUser = { id: "lantern-maya", name: "Maya R." };

let warnings: string[];
beforeEach(async () => {
  warnings = [];
  vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => void warnings.push(args.join(" ")));
  await env.DB.batch(
    ["moderation_events", "votes", "posts", "sessions", "handoff_tokens", "rate_limits", "users"].map((t) =>
      env.DB.prepare(`DELETE FROM ${t}`),
    ),
  );
});
afterEach(() => vi.restoreAllMocks());

type Send = (request: Request) => Promise<Response>;
const secretWorker = createWorker(example);
const onSecretBoard: Send = (request) =>
  secretWorker.fetch!(request as never, { ...env, CHERAMI_SECRET: SECRET } as never, ctx) as Promise<Response>;
// The Worker tests' bundled board: a key pair at a JWKS URL, with an issuer, and no secret.
const onKeyPairBoard: Send = (request) => exports.default.fetch(request);

const post = (send: Send, path: string, body: unknown, origin = ORIGIN, at = ORIGIN) =>
  send(
    new Request(`${at}${path}`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
const launchOn = (send: Send, token: string) => post(send, "/api/session/launch", { token });
const handoffOn = (send: Send, token: string) => post(send, "/api/session", { token, state: STATE });
const tokenOf = (url: string) => new URL(url).hash.slice("#launch=".length);
const launchReason = () => warnings.find((w) => w.startsWith("cherami: rejected launch token:")) ?? "";
const handoffReason = () => warnings.find((w) => w.startsWith("cherami: rejected handoff token:")) ?? "";

/** A launch token signed by hand, for what createLaunchUrl never mints. */
async function handMade(
  key: CryptoKey | Uint8Array,
  options: { alg?: string; kid?: string; typ?: string; lifetime?: number; age?: number; claims?: object } = {},
) {
  const now = Math.floor(Date.now() / 1000) - (options.age ?? 0);
  return new SignJWT({ name: "Maya R.", ...options.claims })
    .setProtectedHeader({
      alg: options.alg ?? "HS256",
      typ: options.typ ?? LAUNCH_TOKEN_TYPE,
      ...(options.kid ? { kid: options.kid } : {}),
    })
    .setSubject("lantern-maya")
    .setAudience(ORIGIN)
    .setIssuedAt(now)
    .setExpirationTime(now + (options.lifetime ?? 60))
    .setJti(crypto.randomUUID())
    .sign(key);
}

describe("a launch link on a board with CHERAMI_SECRET", () => {
  const launchUrl = (options: { path?: string; boardUrl?: string } = {}) =>
    createLaunchUrl({ boardUrl: ORIGIN, user, secret: SECRET, ...options });

  it("signs in once with the token, keeping only sub and name, with the usual session cookie", async () => {
    const response = await launchOn(onSecretBoard, tokenOf(await launchUrl()));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ viewer: { displayName: "Maya R.", admin: false } });
    expect(response.headers.get("set-cookie")).toMatch(/^__Host-cherami_session=[\w-]{43}; Path=\/; HttpOnly; Secure;/);
    const stored = await env.DB.prepare("SELECT host_user_id, display_name FROM users").all();
    expect(stored.results).toEqual([{ host_user_id: "lantern-maya", display_name: "Maya R." }]);
  });

  it('refuses the same link opened again, with "sign in again"', async () => {
    const token = tokenOf(await launchUrl());
    expect((await launchOn(onSecretBoard, token)).status).toBe(200);
    const again = await launchOn(onSecretBoard, token);
    expect(again.status).toBe(401);
    expect(await again.json()).toEqual({ error: "sign_in_again" });
    expect(launchReason()).toBe("cherami: rejected launch token: already used");
  });

  it.each([
    ["older than 60 seconds", () => handMade(bytes(SECRET), { age: 95 }), `"exp" claim timestamp check failed`],
    [
      "living longer than 60 seconds",
      () => handMade(bytes(SECRET), { lifetime: 120 }),
      "launch tokens may live at most 60 seconds",
    ],
    [
      "for another board's address",
      async () => tokenOf(await launchUrl({ boardUrl: "https://feedback.other.test" })),
      `unexpected "aud" claim value`,
    ],
    ["carrying a nonce", () => handMade(bytes(SECRET), { claims: { nonce: STATE } }), "a launch token has no nonce"],
    ["without the launch typ", () => handMade(bytes(SECRET), { typ: "JWT" }), "it isn't a launch token (typ)"],
    [
      "signed with another secret",
      () => handMade(bytes("someone-elses-secret-0123456789-abcdefgh")),
      "signature verification failed",
    ],
    ["signed with HS384", () => handMade(bytes(SECRET), { alg: "HS384" }), "the board only has CHERAMI_SECRET"],
  ])("refuses a launch token %s, and logs why", async (_, token, reason) => {
    const response = await launchOn(onSecretBoard, await token());
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "sign_in_again" });
    expect(launchReason()).toContain(reason);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM sessions").first("n")).toBe(0);
  });

  it("refuses a launch token sent as a handoff token", async () => {
    const response = await handoffOn(onSecretBoard, tokenOf(await launchUrl()));
    expect(response.status).toBe(401);
    expect(handoffReason()).toContain("a launch token can't be used as a handoff token");
  });

  it("refuses a handoff token sent as a launch token", async () => {
    const handoff = await mintHandoffToken({ boardUrl: ORIGIN, user, state: STATE, secret: SECRET });
    const response = await launchOn(onSecretBoard, handoff);
    expect(response.status).toBe(401);
    expect(launchReason()).toContain("it isn't a launch token (typ)");
    // Still unused: the handoff it really is works where it belongs.
    expect((await handoffOn(onSecretBoard, handoff)).status).toBe(200);
  });

  it("refuses a launch from another site's page (CSRF) and a missing token", async () => {
    const token = tokenOf(await launchUrl());
    expect((await post(onSecretBoard, "/api/session/launch", { token }, "https://evil.test")).status).toBe(403);
    expect((await post(onSecretBoard, "/api/session/launch", {})).status).toBe(400);
    expect((await launchOn(onSecretBoard, token)).status).toBe(200);
  });

  it("refuses launch links on a board whose own auth adapter can't verify them", async () => {
    const custom = createWorker(example, {
      auth: () => ({
        verifyHandoff: async () => ({
          user: { hostUserId: "x", displayName: "X" },
          tokenId: "t",
          expiresAt: 0,
          state: "",
        }),
        isAdmin: () => false,
      }),
    });
    const send: Send = (request) => custom.fetch!(request as never, env as never, ctx) as Promise<Response>;
    const response = await launchOn(send, tokenOf(await launchUrl()));
    expect(response.status).toBe(401);
    expect(launchReason()).toContain("doesn't accept launch tokens");
  });
});

describe("a launch link on a board at a path", () => {
  const AT = "https://example.test/feedback";
  const config = (url: string): CheramiConfig => {
    const { origin: _origin, ...rest } = example;
    return { ...rest, url, images: false };
  };
  const boardAt = (url: string): Send => {
    const worker = createWorker(config(url));
    return (request) =>
      worker.fetch!(request as never, { ...env, CHERAMI_SECRET: SECRET } as never, ctx) as Promise<Response>;
  };
  const launchAt = (send: Send, basePath: string, token: string) =>
    post(send, `${basePath}/api/session/launch`, { token }, "https://example.test", "https://example.test");

  it("opens the page under the board's path and signs in with a cookie for that path", async () => {
    const url = await createLaunchUrl({ boardUrl: AT, user, secret: SECRET, path: "/posts/12?ref=app" });
    expect(url.startsWith(`${AT}/posts/12?ref=app#launch=`)).toBe(true);
    const response = await launchAt(boardAt(AT), "/feedback", tokenOf(url));
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toMatch(/^__Secure-cherami_session=[\w-]{43}; Path=\/feedback\/;/);
  });

  it("doesn't work on a board at a sibling path", async () => {
    const token = tokenOf(await createLaunchUrl({ boardUrl: AT, user, secret: SECRET }));
    for (const sibling of ["https://example.test/ideas", "https://example.test/feedbackx"]) {
      const response = await launchAt(boardAt(sibling), new URL(sibling).pathname, token);
      expect(response.status).toBe(401);
    }
    expect(warnings.filter((w) => w.includes(`unexpected "aud" claim value`))).toHaveLength(2);
    expect((await launchAt(boardAt(AT), "/feedback", token)).status).toBe(200);
  });
});

describe("a launch link on a key-pair board, without CHERAMI_SECRET", () => {
  const HOST = keyPair.host!;
  let es256: CryptoKeyPair;
  const realFetch = globalThis.fetch;
  beforeEach(async () => {
    es256 ??= (await generateKeyPair("ES256", { extractable: true })) as CryptoKeyPair;
    const jwks = { keys: [{ ...(await exportJWK(es256.publicKey)), kid: "key-a", alg: "ES256", use: "sig" }] };
    await clearJwksCache(HOST.jwksUrl!);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      return url === HOST.jwksUrl ? Response.json(jwks) : realFetch(input, init);
    });
  });
  const key = () => ({ privateKey: es256.privateKey, kid: "key-a", alg: "ES256" });
  const launchUrl = () => createLaunchUrl({ boardUrl: ORIGIN, user, issuer: HOST.issuer!, key: key() });

  it("signs in with an ES256 launch token, once", async () => {
    const token = tokenOf(await launchUrl());
    expect((await launchOn(onKeyPairBoard, token)).status).toBe(200);
    expect((await launchOn(onKeyPairBoard, token)).status).toBe(401);
  });

  it("refuses a launch token sent as a handoff token, before fetching keys", async () => {
    const response = await handoffOn(onKeyPairBoard, tokenOf(await launchUrl()));
    expect(response.status).toBe(401);
    expect(handoffReason()).toContain("a launch token can't be used as a handoff token");
    expect(globalThis.fetch).not.toHaveBeenCalledWith(HOST.jwksUrl, expect.anything());
  });

  it("refuses a handoff token sent as a launch token", async () => {
    const handoff = await mintHandoffToken({ boardUrl: ORIGIN, user, state: STATE, issuer: HOST.issuer!, key: key() });
    expect((await launchOn(onKeyPairBoard, handoff)).status).toBe(401);
    expect(launchReason()).toContain("it isn't a launch token (typ)");
  });

  it("refuses an HS256 launch token: the header can't switch it to a secret", async () => {
    const token = await handMade(bytes(SECRET), { claims: { iss: HOST.issuer } });
    expect((await launchOn(onKeyPairBoard, token)).status).toBe(401);
    expect(launchReason()).toContain("CHERAMI_SECRET isn't set on the board");
  });

  it("refuses an ES256 launch token living longer than 60 seconds", async () => {
    const token = await handMade(es256.privateKey, {
      alg: "ES256",
      kid: "key-a",
      lifetime: 90,
      claims: { iss: HOST.issuer },
    });
    expect((await launchOn(onKeyPairBoard, token)).status).toBe(401);
    expect(launchReason()).toContain("launch tokens may live at most 60 seconds");
  });
});
