// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { env } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { base64url, exportJWK, exportSPKI, generateKeyPair, SignJWT, type CryptoKey, type JSONWebKeySet } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import example from "../../../../examples/demo-host/cherami.config";
import { resolveConfig } from "../../src/config/resolve";
import { mintHandoffToken, publicJwks, signInHandler, type HostUser } from "../../src/host";
import { InvalidHandoff } from "../../src/worker/auth";
import { loadBoard } from "../../src/worker/board";
import { createWorker } from "../../src/worker/factory";
import { jwtAuth, verifyHandoff } from "../../src/worker/handoff";
import { clearJwksCache } from "../../src/worker/jwks";
import keyPair from "../fixtures/key-pair-config";

// Sign-in with the secret the board shares with the app (HS256), on Workers: the example host,
// Lantern, as `cherami init` sets it up. The board reads CHERAMI_SECRET from its env like DB.
const ORIGIN = example.origin!;
const APP = "https://lantern.test";
const SECRET = "lantern-test-secret-0123456789-abcdefghij";
const OTHER_SECRET = "someone-elses-secret-0123456789-abcdefgh";
const STATE = "tab-state-1";
const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
const bytes = (text: string) => new TextEncoder().encode(text);

// The example's board on Workers, with the secret as a binding.
const secretBoard = createWorker(example);
const boardEnv = (secret: string | null = SECRET) =>
  secret === null ? { ...env } : { ...env, CHERAMI_SECRET: secret };

let warnings: string[];
let logged: string[];
beforeEach(async () => {
  warnings = [];
  vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => void warnings.push(args.join(" ")));
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(" ")));
  await env.DB.batch(
    ["moderation_events", "votes", "posts", "sessions", "handoff_tokens", "rate_limits", "users"].map((t) =>
      env.DB.prepare(`DELETE FROM ${t}`),
    ),
  );
});
afterEach(() => vi.restoreAllMocks());

const user: HostUser = { id: "lantern-maya", name: "Maya R." };
const mint = (overrides: { secret?: string; boardOrigin?: string; issuer?: string } = {}) =>
  mintHandoffToken({ boardOrigin: ORIGIN, user, state: STATE, secret: SECRET, ...overrides });

/** A token signed by hand, for what cherami/host never mints. */
async function handMade(key: CryptoKey | Uint8Array, alg: string, claims: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ name: "Maya R.", nonce: STATE, ...claims })
    .setProtectedHeader({ alg })
    .setSubject("lantern-maya")
    .setAudience(ORIGIN)
    .setIssuedAt(now)
    .setExpirationTime(now + 120)
    .setJti(crypto.randomUUID())
    .sign(key);
}

/** An unsigned token (`alg: none`), which jose won't make. */
function unsigned() {
  const now = Math.floor(Date.now() / 1000);
  const part = (value: unknown) => base64url.encode(JSON.stringify(value));
  return `${part({ alg: "none", typ: "JWT" })}.${part({
    sub: "lantern-maya",
    name: "Maya R.",
    nonce: STATE,
    aud: ORIGIN,
    iat: now,
    exp: now + 120,
    jti: crypto.randomUUID(),
  })}.`;
}

const exchangeOn = (send: (request: Request) => Promise<Response>, token: string, state = STATE) =>
  send(
    new Request(`${ORIGIN}/api/session`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ token, state }),
    }),
  );
const onSecretBoard = (request: Request, secret: string | null = SECRET) =>
  secretBoard.fetch!(request as never, boardEnv(secret) as never, ctx) as Promise<Response>;
// The Worker tests' bundled board: a key-pair board, as on v0.3.0, with no CHERAMI_SECRET.
const onKeyPairBoard = (request: Request) => exports.default.fetch(request);

/** The refusal's log reason, after `cherami: rejected handoff token:`. */
const reason = () => warnings.find((w) => w.startsWith("cherami: rejected handoff token:")) ?? "";

describe("a board with CHERAMI_SECRET", () => {
  it("accepts an HS256 token signed with the secret, keeping only sub and name", async () => {
    const response = await exchangeOn(onSecretBoard, await mint());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ viewer: { displayName: "Maya R.", admin: false } });
    const stored = await env.DB.prepare("SELECT * FROM users WHERE host_user_id = 'lantern-maya'").first();
    expect(Object.keys(stored ?? {}).sort()).toEqual([
      "created_at",
      "display_name",
      "host_user_id",
      "id",
      "updated_at",
    ]);
  });

  it.each([
    [
      "signed with the wrong secret",
      () => mint({ secret: OTHER_SECRET }),
      "signature verification failed: the token isn't signed with the board's CHERAMI_SECRET",
    ],
    [
      "for another board's origin",
      () => mint({ boardOrigin: "https://feedback.other.test" }),
      `unexpected "aud" claim value`,
    ],
    [
      "expired",
      async () => {
        const now = Math.floor(Date.now() / 1000) - 600;
        return new SignJWT({ name: "Maya R.", nonce: STATE })
          .setProtectedHeader({ alg: "HS256" })
          .setSubject("lantern-maya")
          .setAudience(ORIGIN)
          .setIssuedAt(now)
          .setExpirationTime(now + 120)
          .setJti(crypto.randomUUID())
          .sign(bytes(SECRET));
      },
      `"exp" claim timestamp check failed`,
    ],
    [
      "signed with ES256 and no keys configured",
      async () => handMade((await generateKeyPair("ES256")).privateKey, "ES256"),
      "the token is signed with ES256, but the board only has CHERAMI_SECRET, which verifies HS256 tokens",
    ],
    [
      "signed with HS384",
      () => handMade(bytes(SECRET), "HS384"),
      "the token is signed with HS384, but the board only has CHERAMI_SECRET, which verifies HS256 tokens",
    ],
    [
      "unsigned (alg: none)",
      async () => unsigned(),
      "the token is signed with none, but the board only has CHERAMI_SECRET, which verifies HS256 tokens",
    ],
  ])("refuses a token %s, and logs why", async (_, token, logged) => {
    const response = await exchangeOn(onSecretBoard, await token());
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "sign_in_again" });
    expect(reason()).toContain(logged);
  });

  it("refuses a reused token, and logs why", async () => {
    const token = await mint();
    expect((await exchangeOn(onSecretBoard, token)).status).toBe(200);
    const again = await exchangeOn(onSecretBoard, token);
    expect(again.status).toBe(401);
    expect(reason()).toBe("cherami: rejected handoff token: already used");
  });

  it("refuses a token minted for another tab's sign-in", async () => {
    expect((await exchangeOn(onSecretBoard, await mint(), "another-tab")).status).toBe(401);
    expect(reason()).toContain("it answers a different sign-in");
  });

  it("refuses a short secret when it starts, without showing it", async () => {
    const short = "too-short-secret";
    const response = await onSecretBoard(new Request(`${ORIGIN}/api/posts`), short);
    expect(response.status).toBe(500);
    const thrown = () => jwtAuth({ origin: ORIGIN, host: resolveConfig(example).host!, secret: short });
    expect(thrown).toThrow("cherami: CHERAMI_SECRET is 16 bytes; it needs at least 32.");
    expect(thrown).not.toThrow(short);
    const inputs = () => ({ database: {} as never, assets: { fetch: async () => new Response() }, secret: short });
    expect(() => loadBoard(inputs, new Request(ORIGIN), resolveConfig(example))).toThrow(/at least 32/);
  });

  it("treats an empty CHERAMI_SECRET as unset, so a key-pair board still starts", async () => {
    const keyPairBoard = createWorker(keyPair);
    const response = await keyPairBoard.fetch!(new Request(`${ORIGIN}/api/posts`) as never, boardEnv("") as never, ctx);
    expect(response.status).toBe(200);
    expect((await onSecretBoard(new Request(`${ORIGIN}/api/posts`), "")).status).toBe(500);
  });

  it("needs the secret or keys to start, and logs which is missing", async () => {
    expect((await onSecretBoard(new Request(`${ORIGIN}/api/posts`), null)).status).toBe(500);
    expect(logged.join(" ")).toContain("`host.jwksUrl` is missing and CHERAMI_SECRET isn't set");
    expect(() => jwtAuth({ origin: ORIGIN, host: resolveConfig(example).host! })).toThrow(
      /`host.jwksUrl` is missing and CHERAMI_SECRET isn't set/,
    );
  });

  it("counts bytes, not characters", () => {
    const host = resolveConfig(example).host!;
    expect(() => jwtAuth({ origin: ORIGIN, host, secret: "é".repeat(16) })).not.toThrow();
    expect(() => jwtAuth({ origin: ORIGIN, host, secret: "e".repeat(31) })).toThrow(/31 bytes/);
  });
});

describe("a key-pair board, without CHERAMI_SECRET", () => {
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

  it("refuses any HS256 token: the header can't switch it to a secret", async () => {
    const response = await exchangeOn(onKeyPairBoard, await handMade(bytes(SECRET), "HS256", { iss: HOST.issuer }));
    expect(response.status).toBe(401);
    expect(reason()).toContain("the token is signed with HS256, but CHERAMI_SECRET isn't set on the board");
  });

  it("refuses an HS256 token whose secret is the public key's bytes (algorithm confusion)", async () => {
    const pem = await exportSPKI(es256.publicKey);
    const jwk = JSON.stringify(await exportJWK(es256.publicKey));
    for (const secret of [pem, jwk]) {
      const token = await handMade(bytes(secret), "HS256", { iss: HOST.issuer });
      expect((await exchangeOn(onKeyPairBoard, token)).status).toBe(401);
    }
    expect(warnings.filter((w) => w.includes("CHERAMI_SECRET isn't set"))).toHaveLength(2);
    expect(globalThis.fetch).not.toHaveBeenCalledWith(HOST.jwksUrl, expect.anything());
  });

  it("refuses an unsigned token (alg: none) without fetching keys", async () => {
    expect((await exchangeOn(onKeyPairBoard, unsigned())).status).toBe(401);
    expect(reason()).toContain(`"alg" (Algorithm) Header Parameter value not allowed`);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("keeps accepting its ES256 tokens, as on v0.3.0", async () => {
    const token = await new SignJWT({ name: "Maya R.", nonce: STATE })
      .setProtectedHeader({ alg: "ES256", kid: "key-a" })
      .setSubject("lantern-maya")
      .setAudience(ORIGIN)
      .setIssuer(HOST.issuer!)
      .setIssuedAt()
      .setExpirationTime("2m")
      .setJti(crypto.randomUUID())
      .sign(es256.privateKey);
    expect((await exchangeOn(onKeyPairBoard, token)).status).toBe(200);
  });
});

describe("a board with both the secret and keys", () => {
  const host = resolveConfig(keyPair).host!;
  let pair: CryptoKeyPair;
  let keys: () => Promise<JSONWebKeySet>;
  beforeEach(async () => {
    pair ??= (await generateKeyPair("ES256", { extractable: true })) as CryptoKeyPair;
    keys = () => publicJwks([{ key: pair.publicKey, kid: "both-1", alg: "ES256" }]);
    await clearJwksCache({ id: ORIGIN, keys });
  });
  const verify = (token: string) => verifyHandoff(token, { origin: ORIGIN, host, keys, secret: SECRET });

  it("accepts each signed its own way", async () => {
    const hs = await mint({ issuer: host.issuer! });
    const es = await mintHandoffToken({
      boardOrigin: ORIGIN,
      user,
      state: STATE,
      issuer: host.issuer!,
      key: { privateKey: pair.privateKey, kid: "both-1", alg: "ES256" },
    });
    await expect(verify(hs)).resolves.toMatchObject({ state: STATE });
    await expect(verify(es)).resolves.toMatchObject({ state: STATE });
  });

  it("still refuses HS256 signed with the public key's bytes", async () => {
    const token = await handMade(bytes(await exportSPKI(pair.publicKey)), "HS256", { iss: host.issuer });
    await expect(verify(token)).rejects.toThrow(InvalidHandoff);
    await expect(verify(token)).rejects.toThrow("signature verification failed");
  });
});

describe("Lantern's sign-in route with signInHandler, and the board in Lantern's own Worker", () => {
  // One Worker: the board on its hostname, Lantern's app on the rest. Both read CHERAMI_SECRET
  // from the same env; nothing else is wired up.
  type LanternEnv = typeof env & { CHERAMI_SECRET: string };
  const lantern: ExportedHandler<LanternEnv> = {
    async fetch(request, workerEnv, workerCtx) {
      const url = new URL(request.url);
      if (url.hostname === new URL(ORIGIN).hostname) return secretBoard.fetch!(request, workerEnv, workerCtx);
      if (url.pathname === "/feedback/sign-in") {
        const handler = signInHandler({
          boardOrigin: ORIGIN,
          secret: workerEnv.CHERAMI_SECRET,
          getUser: (req) => (req.headers.get("cookie") === "lantern=maya" ? user : null),
          signIn: (req, returnHere) =>
            Response.redirect(new URL(`/login?next=${encodeURIComponent(returnHere)}`, req.url).href, 303),
        });
        return handler(request as unknown as Request) as never;
      }
      return new Response("Lantern") as never;
    },
  };
  const send = (request: Request, cookie?: string) => {
    if (cookie) request.headers.set("cookie", cookie);
    return lantern.fetch!(request as never, boardEnv() as never, ctx) as unknown as Promise<Response>;
  };

  it("sends someone signed out through Lantern's sign-in and back, then signs them in", async () => {
    const returnTo = `${ORIGIN}/posts/1?cherami_state=${STATE}`;
    const route = `${APP}/feedback/sign-in?return_to=${encodeURIComponent(returnTo)}`;

    const signedOut = await send(new Request(route));
    expect(signedOut.status).toBe(303);
    const login = new URL(signedOut.headers.get("location")!);
    expect(login.origin + login.pathname).toBe(`${APP}/login`);
    expect(login.searchParams.get("next")).toBe(route);

    // Back from Lantern's sign-in to the same route, now signed in.
    const signedIn = await send(new Request(login.searchParams.get("next")!), "lantern=maya");
    expect(signedIn.status).toBe(303);
    expect(signedIn.headers.get("cache-control")).toBe("no-store");
    const back = new URL(signedIn.headers.get("location")!);
    expect(back.origin + back.pathname + back.search).toBe(returnTo);
    const token = back.hash.replace("#token=", "");

    const session = await exchangeOn((request) => send(request), token);
    expect(session.status).toBe(200);
    expect(await session.json()).toEqual({ viewer: { displayName: "Maya R.", admin: false } });
  });

  it("answers 400 for a return_to off the board, and redirects nowhere", async () => {
    const response = await send(
      new Request(`${APP}/feedback/sign-in?return_to=${encodeURIComponent("https://evil.test/?cherami_state=x")}`),
      "lantern=maya",
    );
    expect(response.status).toBe(400);
    expect(response.headers.get("location")).toBeNull();
  });
});
