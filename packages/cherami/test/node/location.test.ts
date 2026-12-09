// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { decodeJwt } from "jose";
import { describe, expect, it } from "vitest";
import { isOnBoard, parseLocation } from "../../src/config/location";
import { brandUrl, configLocation, resolveConfig } from "../../src/config/resolve";
import { checkReturnTo, handoffRedirect, mintHandoffToken, signInHandler } from "../../src/host";
import { verifyHandoff } from "../../src/worker/handoff";

// A board's location, from the one setting, and the sign-in checks that bind to it: the return URL
// the host's sign-in route accepts and the audience of the token it mints.
const SECRET = "a-test-secret-that-is-long-enough-1234";
const AT_PATH = "https://example.test/feedback";
const AT_HOST = "https://feedback.example.test";
const user = { id: "lantern-maya", name: "Maya R." };
const host = { jwksUrl: null, issuer: null, algorithms: ["ES256"], adminUserIds: [] };
const back = (url: string) => `${url}${url.includes("?") ? "&" : "?"}cherami_state=s1`;

describe("parseLocation", () => {
  it("takes the origin and base path from the board's address", () => {
    expect(parseLocation(AT_HOST)).toEqual({ origin: AT_HOST, basePath: "", url: AT_HOST });
    expect(parseLocation(`${AT_HOST}/`)).toEqual({ origin: AT_HOST, basePath: "", url: AT_HOST });
    expect(parseLocation(AT_PATH)).toEqual({ origin: "https://example.test", basePath: "/feedback", url: AT_PATH });
    expect(parseLocation("https://EXAMPLE.test:443/feedback/")).toEqual(parseLocation(AT_PATH));
    expect(parseLocation("http://localhost:8790/a/b").basePath).toBe("/a/b");
    // The path keeps its case: paths are case-sensitive.
    expect(parseLocation("https://example.test/Feedback").basePath).toBe("/Feedback");
  });

  it("refuses an address that isn't a plain location", () => {
    for (const bad of [
      "feedback.example.test",
      "ftp://example.test/feedback",
      "https://user:pw@example.test/feedback",
      "https://example.test/feedback?x=1",
      "https://example.test/feedback#top",
      "https://example.test/feedback/../other",
      "https://example.test/./feedback",
      "https://example.test//feedback",
      "https://example.test/feed%2Fback",
      "https://example.test/feed%20back",
      "https://example.test\\feedback",
    ]) {
      expect(() => parseLocation(bad)).toThrow(/^cherami: `url` /);
    }
  });

  it("allows only letters, digits, -, _ and . in the path, and names the character it refuses", () => {
    expect(parseLocation("https://example.test/Feed-back_2.0/v1").basePath).toBe("/Feed-back_2.0/v1");
    const refused: [string, string][] = [
      ["https://example.test/a;b", '";"'],
      ["https://example.test/feedback*", '"*"'],
      ["https://example.test/a,b", '","'],
      ["https://example.test/a b", "a space"],
      ["https://example.test/feed%62ack", '"%"'],
      ["https://example.test/a%3Bb", '"%"'],
      ["https://example.test/a=b", '"="'],
      ["https://example.test/a:b", '":"'],
      ["https://example.test/a@b", '"@"'],
      ["https://example.test/a~b", '"~"'],
      ["https://example.test/fé", '"é"'],
    ];
    for (const [url, character] of refused) {
      expect(() => parseLocation(url)).toThrow(
        `cherami: \`url\` has ${character} in its path; a path may only have letters, digits, "-", "_" and "."`,
      );
    }
    expect(() => parseLocation("https://example.test/./feedback")).toThrow('has a "." path segment');
    expect(() => parseLocation("https://example.test/feedback/..")).toThrow('has a ".." path segment');
    expect(() => parseLocation("https://example.test/a//b")).toThrow("has an empty path segment");
  });
});

describe("isOnBoard", () => {
  const board = parseLocation(AT_PATH);
  it("matches the board's path and pages under it, by whole segments and case", () => {
    for (const ok of [
      "https://example.test/feedback",
      "https://example.test/feedback/",
      "https://example.test/feedback/posts/12?sort=new",
      "https://EXAMPLE.test/feedback/",
      "https://example.test:443/feedback/",
    ]) {
      expect([ok, isOnBoard(ok, board)]).toEqual([ok, true]);
    }
    for (const no of [
      "https://example.test/",
      "https://example.test/other",
      "https://example.test/feedbackx",
      "https://example.test/feedbackx/posts/1",
      "https://example.test/Feedback/",
      "https://example.test/FEEDBACK/",
      "https://example.test/feedback/../other",
      "https://example.test/feedback/%2e%2e/other",
      "https://example.test/feedback%2F..%2Fother",
      "https://example.test/feedback/..%2Fother",
      "https://example.test/feedback/..%5Cother",
      "https://example.test/feedback\\..\\other",
      "http://example.test/feedback/",
      "https://example.test:8443/feedback/",
      "https://feedback.example.test/feedback/",
      "https://u:p@example.test/feedback/",
      "not a url",
    ]) {
      expect([no, isOnBoard(no, board)]).toEqual([no, false]);
    }
  });

  it("matches every path of a board at the root of its host", () => {
    const root = parseLocation(AT_HOST);
    expect(isOnBoard(`${AT_HOST}/posts/1`, root)).toBe(true);
    expect(isOnBoard("https://feedback.example.test.evil.example/", root)).toBe(false);
  });
});

describe("the location setting", () => {
  it("is `url`, or `origin` for a board at the root of its host, never both", () => {
    expect(configLocation({ url: AT_PATH })?.basePath).toBe("/feedback");
    expect(configLocation({ origin: AT_HOST })?.url).toBe(AT_HOST);
    expect(configLocation({})).toBeNull();
    expect(() => resolveConfig({ url: "https://example.test/a;b", name: "Lantern" })).toThrow(
      'cherami: `url` has ";" in its path',
    );
    expect(() => configLocation({ origin: "https://example.test/*" })).toThrow('cherami: `origin` has "*" in its path');
    expect(() => configLocation({ url: AT_HOST, origin: AT_HOST })).toThrow(/`url` or `origin`, not both/);
    expect(() => configLocation({ origin: AT_PATH })).toThrow(
      /`origin` can't have a path; .*url: "https:\/\/example\.test\/feedback"/,
    );
  });

  it("puts brand files under the base path, and leaves absolute URLs alone", () => {
    const board = resolveConfig(
      { url: `${AT_PATH}/`, name: "Lantern", theme: "./theme.css", logo: { src: "https://cdn.example/logo.svg" } },
      brandUrl,
    );
    expect(board).toMatchObject({
      origin: "https://example.test",
      url: AT_PATH,
      basePath: "/feedback",
      theme: "/feedback/brand/theme.css",
      logo: { src: "https://cdn.example/logo.svg" },
    });
    const bare = resolveConfig({ origin: AT_HOST, name: "Lantern", theme: "./theme.css" }, brandUrl);
    expect(bare).toMatchObject({ url: AT_HOST, basePath: "", theme: "/brand/theme.css" });
  });
});

describe("return_to at a path", () => {
  it("accepts only pages on the board's exact location", () => {
    expect(checkReturnTo(back(`${AT_PATH}/posts/1`), AT_PATH)).toEqual({
      returnTo: `${AT_PATH}/posts/1?cherami_state=s1`,
      state: "s1",
    });
    expect(checkReturnTo(back(`${AT_PATH}/`), `${AT_PATH}/`)?.state).toBe("s1");
    for (const url of [
      "https://example.test/other",
      "https://example.test/feedbackx",
      "https://example.test/feedback/../other",
      "https://example.test/feedback/%2e%2e/other",
      "https://example.test/feedback%2f..%2fother",
      "https://example.test/feedback/..%2Fother",
      "https://example.test/Feedback/",
      "https://example.test/",
      `${AT_HOST}/`,
    ]) {
      expect([url, checkReturnTo(back(url), AT_PATH)]).toEqual([url, null]);
    }
  });

  it("refuses a page under a path for a board at the root of another host", () => {
    expect(checkReturnTo(back(`${AT_PATH}/`), AT_HOST)).toBeNull();
    expect(checkReturnTo(back(`${AT_HOST}/posts/1`), AT_HOST)?.state).toBe("s1");
  });

  it("is checked by handoffRedirect and signInHandler the same way", async () => {
    expect(
      await handoffRedirect({ boardUrl: AT_PATH, returnTo: back("https://example.test/other"), user, secret: SECRET }),
    ).toBeNull();
    const handler = signInHandler({
      boardUrl: AT_PATH,
      secret: SECRET,
      getUser: () => user,
      signIn: () => new Response(),
    });
    const ask = (returnTo: string) =>
      handler(new Request(`https://lantern.example/sign-in?return_to=${encodeURIComponent(returnTo)}`));
    expect((await ask(back("https://example.test/feedbackx/"))).status).toBe(400);
    expect((await ask(back("https://example.test/feedback/../other"))).status).toBe(400);
    const ok = await ask(back(`${AT_PATH}/posts/1`));
    expect(ok.status).toBe(303);
    const location = new URL(ok.headers.get("location")!);
    expect(`${location.origin}${location.pathname}`).toBe(`${AT_PATH}/posts/1`);
  });

  it("still takes boardOrigin, the earlier name, and never both", async () => {
    expect(checkReturnTo(back(`${AT_HOST}/`), AT_HOST)).not.toBeNull();
    const token = await mintHandoffToken({ boardOrigin: AT_HOST, user, state: "s1", secret: SECRET });
    expect(decodeJwt(token).aud).toBe(AT_HOST);
    // As before boardUrl, only boardOrigin's origin counts.
    const trimmed = await mintHandoffToken({
      boardOrigin: `${AT_HOST}/sign-in?x=1`,
      user,
      state: "s1",
      secret: SECRET,
    });
    expect(decodeJwt(trimmed).aud).toBe(AT_HOST);
    await expect(
      mintHandoffToken({ boardOrigin: AT_HOST, boardUrl: AT_HOST, user, state: "s1", secret: SECRET } as never),
    ).rejects.toThrow("cherami/host: pass boardUrl or boardOrigin, not both");
    expect(() => checkReturnTo(back(`${AT_HOST}/`), "feedback.example.test")).toThrow(/^cherami\/host: `boardUrl` /);
  });
});

describe("the token audience", () => {
  it("is the board's address with no trailing slash, and only that board accepts it", async () => {
    const token = await mintHandoffToken({ boardUrl: `${AT_PATH}/`, user, state: "s1", secret: SECRET });
    expect(decodeJwt(token).aud).toBe(AT_PATH);
    const verify = (url: string) => verifyHandoff(token, { url, host, secret: SECRET });
    await expect(verify(AT_PATH)).resolves.toMatchObject({ state: "s1" });
    await expect(verify(`${AT_PATH}/`)).resolves.toMatchObject({ state: "s1" });
    for (const other of [
      "https://example.test",
      "https://example.test/other",
      "https://example.test/feedbackx",
      "https://example.test/Feedback",
      "https://example.test/feedback/posts",
    ]) {
      await expect(verify(other)).rejects.toThrow(/aud/);
    }
  });

  it("stays the origin for a board at the root of its host, as before url", async () => {
    const token = await mintHandoffToken({ boardUrl: AT_HOST, user, state: "s1", secret: SECRET });
    expect(decodeJwt(token).aud).toBe(AT_HOST);
    await expect(verifyHandoff(token, { origin: AT_HOST, host, secret: SECRET })).resolves.toBeTruthy();
    await expect(verifyHandoff(token, { url: AT_PATH, host, secret: SECRET })).rejects.toThrow(/aud/);
  });
});
