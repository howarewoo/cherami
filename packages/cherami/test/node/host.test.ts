// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeJwt, decodeProtectedHeader, type JWK } from "jose";
import {
  createLaunchUrl,
  handoffRedirect,
  isNoPrompt,
  jwksResponse,
  mintHandoffToken,
  publicJwks,
  signInHandler,
} from "../../src/host";
import { verifyHandoff, verifyLaunch } from "../../src/worker/handoff";
import { clearJwksCache } from "../../src/worker/jwks";

// cherami/host in Node, with a Node KeyObject, checked by the board's own verifier.
const ORIGIN = "https://feedback.lantern.example";
const host = {
  jwksUrl: "https://lantern.example/.well-known/jwks.json",
  issuer: "https://lantern.example",
  algorithms: ["RS256"],
  adminUserIds: [],
};

// Node 24.7 and later can make ML-DSA keys.
const mlDsa = (() => {
  try {
    generateKeyPairSync("ml-dsa-44" as "ed25519");
    return true;
  } catch {
    return false;
  }
})();

afterEach(() => vi.restoreAllMocks());

describe("cherami/host in Node", () => {
  it("mints with a KeyObject and the board verifies it", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const jwks = await publicJwks([{ key: publicKey, kid: "rsa-1", alg: "RS256" }]);
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => jwksResponse(jwks));
    await clearJwksCache(host.jwksUrl);

    const location = await handoffRedirect({
      returnTo: `${ORIGIN}/?cherami_state=s1`,
      boardOrigin: ORIGIN,
      issuer: host.issuer,
      user: { id: "lantern-jonas", name: "Jonas P." },
      key: { privateKey, kid: "rsa-1", alg: "RS256" },
    });
    const token = new URL(location!).hash.slice("#token=".length);
    const handoff = await verifyHandoff(token, { origin: ORIGIN, host });
    expect(handoff).toMatchObject({ user: { hostUserId: "lantern-jonas", displayName: "Jonas P." }, state: "s1" });
  });

  it.each([
    ["RSA", "RS256", () => generateKeyPairSync("rsa", { modulusLength: 2048 }), ["n", "e"]],
    ["EC", "ES256", () => generateKeyPairSync("ec", { namedCurve: "P-256" }), ["crv", "x", "y"]],
    ["OKP", "EdDSA", () => generateKeyPairSync("ed25519"), ["crv", "x"]],
  ] as const)("publishes only the public members of an %s private KeyObject", async (_, alg, generate, members) => {
    const { privateKey } = generate();
    const jwks = await publicJwks([{ key: privateKey, kid: "k1", alg }]);
    expect(Object.keys(jwks.keys[0]!).sort()).toEqual(["kty", ...members, "kid", "alg", "use"].sort());
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => jwksResponse(jwks));
    await clearJwksCache(host.jwksUrl);

    const token = await mintHandoffToken({
      boardOrigin: ORIGIN,
      issuer: host.issuer,
      user: { id: "lantern-jonas", name: "Jonas P." },
      state: "s3",
      key: { privateKey, kid: "k1", alg },
    });
    const handoff = verifyHandoff(token, { origin: ORIGIN, host: { ...host, algorithms: [alg] } });
    await expect(handoff).resolves.toMatchObject({ state: "s3" });
  });

  // ML-DSA keys (kty "AKP") keep their private part in `priv`; they must never be published.
  it.skipIf(!mlDsa)("refuses an ML-DSA key", async () => {
    const { privateKey } = generateKeyPairSync("ml-dsa-44" as "ed25519");
    await expect(publicJwks([{ key: privateKey, kid: "k1", alg: "ES256" }])).rejects.toThrow(
      "cherami/host: AKP keys can't be published; use an RSA, EC or OKP key",
    );
  });

  it("publishes a WebCrypto private JWK (key_ops and ext) as a key the board verifies with", async () => {
    const { privateKey } = (await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const jwk = (await crypto.subtle.exportKey("jwk", privateKey)) as JWK;
    expect(jwk).toMatchObject({ key_ops: ["sign"], ext: true });
    const jwks = await publicJwks([{ key: jwk, kid: "rsa-2", alg: "RS256" }]);
    expect(jwks.keys[0]).not.toHaveProperty("key_ops");
    expect(jwks.keys[0]).not.toHaveProperty("ext");
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => jwksResponse(jwks));
    await clearJwksCache(host.jwksUrl);

    const token = await mintHandoffToken({
      boardOrigin: ORIGIN,
      issuer: host.issuer,
      user: { id: "lantern-jonas", name: "Jonas P." },
      state: "s2",
      key: { privateKey: jwk, kid: "rsa-2", alg: "RS256" },
    });
    await expect(verifyHandoff(token, { origin: ORIGIN, host })).resolves.toMatchObject({ state: "s2" });
  });
});

describe("cherami/host with the shared secret", () => {
  const BOARD = "https://feedback.lantern.example";
  const SECRET = "lantern-test-secret-0123456789-abcdefghij";
  const secretHost = { jwksUrl: null, issuer: null, algorithms: ["ES256"], adminUserIds: [] };
  const maya = { id: "lantern-maya", name: "Maya R." };

  it("mints an HS256 token with no kid, which a board with the same secret accepts", async () => {
    const token = await mintHandoffToken({ boardOrigin: BOARD, user: maya, state: "s1", secret: SECRET });
    expect(decodeProtectedHeader(token)).toEqual({ alg: "HS256", typ: "JWT" });
    const claims = decodeJwt(token);
    expect(claims.exp! - claims.iat!).toBe(120);
    expect(claims).toMatchObject({ aud: BOARD, nonce: "s1", sub: "lantern-maya", name: "Maya R." });
    await expect(verifyHandoff(token, { origin: BOARD, host: secretHost, secret: SECRET })).resolves.toMatchObject({
      state: "s1",
    });
    await expect(
      verifyHandoff(token, { origin: BOARD, host: secretHost, secret: "another-secret-0123456789-abcdefghijk" }),
    ).rejects.toThrow("signature verification failed");
  });

  it("refuses a short secret, both a secret and a key, or neither", async () => {
    const base = { boardOrigin: BOARD, user: maya, state: "s1" };
    await expect(mintHandoffToken({ ...base, secret: "short" })).rejects.toThrow(
      "cherami/host: the secret is 5 bytes; it needs at least 32",
    );
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const both = { ...base, secret: SECRET, key: { privateKey, kid: "k", alg: "ES256" } } as never;
    await expect(mintHandoffToken(both)).rejects.toThrow("cherami/host: pass either secret or key, not both");
    // The likeliest mistake: `secret: env.CHERAMI_SECRET` with the app's variable unset.
    const unset = { ...base, secret: undefined } as never;
    await expect(mintHandoffToken(unset)).rejects.toThrow(
      "cherami/host: the secret is missing: pass secret, the board's CHERAMI_SECRET (is it set in your app?), or key for a key pair",
    );
    expect(() =>
      signInHandler({
        boardOrigin: BOARD,
        secret: undefined as never,
        getUser: () => maya,
        signIn: () => new Response(),
      }),
    ).toThrow("cherami/host: the secret is missing");
    await expect(
      handoffRedirect({ ...base, returnTo: `${BOARD}/?cherami_state=s1`, key: undefined } as never),
    ).rejects.toThrow("cherami/host: the secret is missing");
    expect(() =>
      signInHandler({ boardOrigin: BOARD, secret: "short", getUser: () => maya, signIn: () => new Response() }),
    ).toThrow("at least 32");
  });

  describe("signInHandler", () => {
    const signIn = vi.fn<(request: Request, returnHere: string) => Response>((_request, returnHere) =>
      Response.redirect(`https://lantern.example/login?next=${encodeURIComponent(returnHere)}`, 303),
    );
    let signedIn: boolean;
    const getUser = vi.fn<() => typeof maya | null>(() => (signedIn ? maya : null));
    const handler = signInHandler({ boardOrigin: BOARD, secret: SECRET, getUser, signIn });
    const route = (returnTo: string) =>
      `https://lantern.example/feedback/sign-in?return_to=${encodeURIComponent(returnTo)}`;
    afterEach(() => {
      signIn.mockClear();
      getUser.mockClear();
    });

    it("mints and redirects back to the board for someone signed in", async () => {
      signedIn = true;
      const returnTo = `${BOARD}/posts/7?cherami_state=s9#ignored`;
      const response = await handler(new Request(route(returnTo)));
      expect(response.status).toBe(303);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      const location = new URL(response.headers.get("location")!);
      expect(`${location.origin}${location.pathname}${location.search}`).toBe(`${BOARD}/posts/7?cherami_state=s9`);
      const token = location.hash.slice("#token=".length);
      const handoff = await verifyHandoff(token, { origin: BOARD, host: secretHost, secret: SECRET });
      expect(handoff).toMatchObject({ user: { hostUserId: "lantern-maya", displayName: "Maya R." }, state: "s9" });
      expect(signIn).not.toHaveBeenCalled();
    });

    it("sends someone signed out through the app's sign-in, back to this same URL", async () => {
      signedIn = false;
      const url = route(`${BOARD}/?cherami_state=s1`);
      const response = await handler(new Request(url));
      expect(signIn).toHaveBeenCalledWith(expect.any(Request), url);
      expect(new URL(response.headers.get("location")!).searchParams.get("next")).toBe(url);
    });

    // Each one is refused with a 400 and no redirect, before asking who the person is.
    it.each([
      ["another origin", "https://evil.example/?cherami_state=s1"],
      ["a suffix of the board's host", "https://feedback.lantern.example.evil.example/?cherami_state=s1"],
      ["a prefix of the board's host", "https://evilfeedback.lantern.example/?cherami_state=s1"],
      ["a parent domain", "https://lantern.example/?cherami_state=s1"],
      ["the board's host as user info", "https://feedback.lantern.example@evil.example/?cherami_state=s1"],
      ["another scheme", "http://feedback.lantern.example/?cherami_state=s1"],
      ["another port", "https://feedback.lantern.example:8443/?cherami_state=s1"],
      ["user info on the board's own origin", "https://u:p@feedback.lantern.example/?cherami_state=s1"],
      ["a scheme-relative URL", "//evil.example/?cherami_state=s1"],
      ["a scheme-relative URL with backslashes", "\\\\evil.example/?cherami_state=s1"],
      ["backslashes after the scheme", "https:\\\\evil.example/?cherami_state=s1"],
      ["a mix of slashes", "https:/\\evil.example/?cherami_state=s1"],
      ["a path only", "/posts/1?cherami_state=s1"],
      ["a javascript: URL", "javascript:alert(1)//?cherami_state=s1"],
      ["a data: URL", "data:text/html,<script>alert(1)</script>"],
      ["a board URL with no state", `${BOARD}/posts/1`],
      ["a board URL with an empty state", `${BOARD}/posts/1?cherami_state=`],
      ["a board URL with a state too long", `${BOARD}/?cherami_state=${"x".repeat(256)}`],
      ["nothing", ""],
    ])("answers 400 for %s", async (_, returnTo) => {
      signedIn = true;
      const response = await handler(new Request(route(returnTo)));
      expect(response.status).toBe(400);
      expect(response.headers.get("location")).toBeNull();
      expect(await response.text()).toBe("Not a sign-in from the feedback board");
      expect(getUser).not.toHaveBeenCalled();
    });

    it("answers 400 with no return_to at all, and 405 to anything but GET and HEAD", async () => {
      expect((await handler(new Request("https://lantern.example/feedback/sign-in"))).status).toBe(400);
      const post = await handler(new Request(route(`${BOARD}/?cherami_state=s1`), { method: "POST" }));
      expect(post.status).toBe(405);
      expect(post.headers.get("allow")).toBe("GET, HEAD");
    });

    it("signs with a key pair too", async () => {
      signedIn = true;
      const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
      const jwks = await publicJwks([{ key: publicKey, kid: "ec-1", alg: "ES256" }]);
      vi.spyOn(globalThis, "fetch").mockImplementation(async () => jwksResponse(jwks));
      const keyHost = { ...secretHost, jwksUrl: "https://lantern.example/.well-known/jwks.json", issuer: "lantern" };
      await clearJwksCache(keyHost.jwksUrl);
      const keyed = signInHandler({
        boardOrigin: BOARD,
        issuer: "lantern",
        key: { privateKey, kid: "ec-1", alg: "ES256" },
        getUser,
        signIn,
      });
      const response = await keyed(new Request(route(`${BOARD}/?cherami_state=s2`)));
      const token = new URL(response.headers.get("location")!).hash.slice("#token=".length);
      await expect(verifyHandoff(token, { origin: BOARD, host: keyHost })).resolves.toMatchObject({ state: "s2" });
    });
  });

  // Automatic sign-in: the board asks "don't prompt" (prompt=none), at its own host and at a path.
  describe.each([
    ["at its own host", BOARD],
    ["at a path", "https://lantern.example/feedback"],
  ])("a don't-prompt sign-in for a board %s", (_, boardUrl) => {
    const signIn = vi.fn<() => Response>(() => new Response("Lantern's login screen"));
    let signedIn: boolean;
    const getUser = vi.fn<() => typeof maya | null>(() => (signedIn ? maya : null));
    const handler = signInHandler({ boardUrl, secret: SECRET, getUser, signIn });
    const route = (returnTo: string) =>
      `https://lantern.example/feedback/sign-in?return_to=${encodeURIComponent(returnTo)}&prompt=none`;
    const deepLink = `${boardUrl}/posts/7?sort=new&cherami_state=s9`;
    afterEach(() => {
      signIn.mockClear();
      getUser.mockClear();
    });

    it("sends someone signed in back with a token, to the same page", async () => {
      signedIn = true;
      const response = await handler(new Request(route(deepLink)));
      expect(response.status).toBe(303);
      const location = new URL(response.headers.get("location")!);
      expect(`${location.origin}${location.pathname}${location.search}`).toBe(deepLink);
      const token = location.hash.slice("#token=".length);
      await expect(verifyHandoff(token, { url: boardUrl, host: secretHost, secret: SECRET })).resolves.toMatchObject({
        state: "s9",
      });
    });

    it("sends someone signed out straight back with not signed in, no token, and never shows the login screen", async () => {
      signedIn = false;
      const response = await handler(new Request(route(deepLink)));
      expect(response.status).toBe(303);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      expect(response.headers.get("location")).toBe(`${deepLink}#error=login_required`);
      expect(signIn).not.toHaveBeenCalled();
    });

    it("still answers 400 for a return address off the board, before asking who the person is", async () => {
      signedIn = false;
      const response = await handler(new Request(route("https://evil.example/?cherami_state=s1")));
      expect(response.status).toBe(400);
      expect(response.headers.get("location")).toBeNull();
      expect(getUser).not.toHaveBeenCalled();
    });

    it("handoffRedirect answers not signed in for user: null, and checks the return address the same way", async () => {
      const request = new Request(route(deepLink));
      expect(isNoPrompt(request)).toBe(true);
      expect(isNoPrompt(route(deepLink).replace("&prompt=none", ""))).toBe(false);
      await expect(handoffRedirect({ boardUrl, returnTo: deepLink, user: null, secret: SECRET })).resolves.toBe(
        `${deepLink}#error=login_required`,
      );
      await expect(
        handoffRedirect({ boardUrl, returnTo: "https://evil.example/?cherami_state=s1", user: null, secret: SECRET }),
      ).resolves.toBeNull();
    });
  });
});

describe("createLaunchUrl", () => {
  const SECRET = "lantern-test-secret-0123456789-abcdefghij";
  const user = { id: "lantern-maya", name: "Maya R." };
  const secretHost = { ...host, jwksUrl: null, issuer: null };
  const launch = (boardUrl: string, path?: string) =>
    createLaunchUrl({ boardUrl, user, secret: SECRET, ...(path === undefined ? {} : { path }) });
  const page = (url: string) => url.slice(0, url.indexOf("#"));

  it("puts a 60-second launch token in the fragment, marked as one, with only sub and name", async () => {
    const url = new URL(await launch(ORIGIN, "/posts/12"));
    expect(`${url.origin}${url.pathname}`).toBe(`${ORIGIN}/posts/12`);
    const token = url.hash.slice("#launch=".length);
    expect(decodeProtectedHeader(token)).toEqual({ alg: "HS256", typ: "cherami-launch+jwt" });
    const claims = decodeJwt(token);
    expect(Object.keys(claims).sort()).toEqual(["aud", "exp", "iat", "jti", "name", "sub"]);
    expect(claims).toMatchObject({ aud: ORIGIN, sub: "lantern-maya", name: "Maya R." });
    expect(claims.exp! - claims.iat!).toBe(60);
    const verified = await verifyLaunch(token, { url: ORIGIN, host: secretHost, secret: SECRET });
    expect(verified.user).toEqual({ hostUserId: "lantern-maya", displayName: "Maya R." });
    await expect(verifyHandoff(token, { url: ORIGIN, host: secretHost, secret: SECRET })).rejects.toThrow(
      "a launch token can't be used as a handoff token",
    );
  });

  it("is for the board's full address at a path, and opens pages under it", async () => {
    const board = "https://lantern.example/feedback";
    expect(page(await launch(board))).toBe(`${board}/`);
    expect(page(await launch(`${board}/`, "/posts/3?ref=app"))).toBe(`${board}/posts/3?ref=app`);
    const token = new URL(await launch(board)).hash.slice("#launch=".length);
    expect(decodeJwt(token).aud).toBe(board);
  });

  it.each([
    "https://evil.example/",
    "//evil.example/",
    "/\\evil.example/",
    "\\evil.example",
    "/%2f%2fevil.example",
    "/posts%2F1",
    "/posts%5c1",
    "/../other",
    "/%2e%2e/other",
    "/posts/../../other",
    "/\t/evil.example",
    "@evil.example",
    "posts/1",
    "javascript:alert(1)",
  ])("opens the board's home for %s", async (path) => {
    for (const board of [ORIGIN, "https://lantern.example/feedback"]) {
      expect(page(await launch(board, path))).toBe(`${board}/`);
    }
  });

  it("drops a fragment in the path, so the token is the only one", async () => {
    expect(page(await launch(ORIGIN, "/posts/1#comments"))).toBe(`${ORIGIN}/posts/1`);
  });

  it("refuses a lifetime over 60 seconds, and an empty user", async () => {
    await expect(createLaunchUrl({ boardUrl: ORIGIN, user, secret: SECRET, expiresIn: 61 })).rejects.toThrow(
      "expiresIn must be 1 to 60 seconds",
    );
    await expect(createLaunchUrl({ boardUrl: ORIGIN, user: { id: "", name: "x" }, secret: SECRET })).rejects.toThrow(
      "user.id must be 1 to 255 characters",
    );
    await expect(createLaunchUrl({ boardUrl: ORIGIN, user, secret: "short" })).rejects.toThrow("at least 32");
  });
});
