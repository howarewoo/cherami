// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import example from "../../../../examples/demo-host/cherami.config";
import { brandUrl, resolveConfig } from "../../src/config/resolve";
import { createApp } from "../../src/worker/app";
import type { AuthAdapter } from "../../src/worker/auth";
import { IMAGE_DELETE_AFTER, IMAGE_UPLOAD_TTL } from "../../src/worker/database";
import { createHandler } from "../../src/worker/handler";
import { IMAGE_MAX_BYTES } from "../../src/worker/images";
import type { PostDetail, PostPage } from "../../src/worker/posts";
import { LIMITS } from "../../src/worker/rate-limit";
import { contains, GIF, JPEG, jpegWithGps, PNG, WEBP } from "../fixtures/images";

// Image uploads on a board that turns them on, with D1 and the R2 bucket bound as IMAGES.
const ORIGIN = example.origin ?? "";
let n = 0;
const auth: AuthAdapter = {
  verifyHandoff: async (credential, now) => ({
    user: { hostUserId: credential, displayName: credential === "admin" ? "Rae T." : credential },
    tokenId: `t-${++n}`,
    expiresAt: now + 60_000,
    state: "s",
  }),
  isAdmin: (user) => user.hostUserId === "admin",
};
const withImages = resolveConfig({ ...example, images: true }, brandUrl);
const withoutImages = resolveConfig({ ...example, images: false }, brandUrl);
const app = createApp({ auth: () => auth }, withImages);

/** Each request's background work (the prune after a write), to wait for. */
let background: Promise<unknown>[] = [];
const ctx = { waitUntil: (promise: Promise<unknown>) => background.push(promise) };
const settled = async () => {
  await Promise.all(background);
  background = [];
};

type Options = { body?: unknown; raw?: Uint8Array | string; type?: string; cookie?: string; origin?: string };
function call(method: string, path: string, options: Options = {}, target = app) {
  const headers = new Headers({ origin: options.origin ?? ORIGIN });
  if (options.body !== undefined) headers.set("content-type", "application/json");
  if (options.type) headers.set("content-type", options.type);
  if (options.cookie) headers.set("cookie", options.cookie);
  const body = (options.raw ?? (options.body === undefined ? null : JSON.stringify(options.body))) as BodyInit | null;
  return target.fetch(new Request(`${ORIGIN}${path}`, { method, headers, body }), env, ctx);
}

async function signIn(who: string) {
  const response = await call("POST", "/api/session", { body: { token: who, state: "s" } });
  expect(response.status).toBe(200);
  return (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

type Uploaded = { image: { id: string; width: number; height: number } };
async function upload(cookie: string, file: Uint8Array = PNG) {
  const response = await call("POST", "/api/images", { raw: file, type: "application/octet-stream", cookie });
  expect(response.status).toBe(201);
  return ((await response.json()) as Uploaded).image.id;
}

async function postWith(cookie: string, images: string[]) {
  const response = await call("POST", "/api/posts", { body: { title: "Look at this", images }, cookie });
  expect(response.status).toBe(201);
  return ((await response.json()) as { post: PostDetail }).post;
}

const read = async (response: Response) => new Uint8Array(await response.arrayBuffer());

let member: string;
let admin: string;

beforeEach(async () => {
  await settled();
  await env.DB.batch(
    [
      "comments",
      "post_images",
      "moderation_events",
      "votes",
      "posts",
      "sessions",
      "handoff_tokens",
      "rate_limits",
      "users",
    ].map((table) => env.DB.prepare(`DELETE FROM ${table}`)),
  );
  member = await signIn("member");
  admin = await signIn("admin");
});

describe("uploading", () => {
  it("takes JPEG, PNG, WebP and GIF from their bytes, whatever the request says they are", async () => {
    for (const [file, type] of [
      [JPEG, "image/jpeg"],
      [PNG, "image/png"],
      [WEBP, "image/webp"],
      [GIF, "image/gif"],
    ] as const) {
      const response = await call("POST", "/api/images", { raw: file, type: "text/plain", cookie: member });
      expect(response.status).toBe(201);
      const { image } = (await response.json()) as Uploaded;
      expect(image).toMatchObject({ width: 3, height: 2 });
      expect(image.id).toMatch(/^[\w-]{22}$/);
      expect((await env.IMAGES.get(image.id))?.httpMetadata?.contentType).toBe(type);
    }
  });

  it("refuses SVG and a text file named .png", async () => {
    const before = (await env.IMAGES.list()).objects.length;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>';
    for (const [raw, type] of [
      [svg, "image/svg+xml"],
      ["just text", "image/png"],
    ] as const) {
      const response = await call("POST", "/api/images", { raw, type, cookie: member });
      expect(response.status).toBe(415);
      expect(await response.json()).toEqual({ error: "unsupported_image" });
    }
    expect((await env.IMAGES.list()).objects).toHaveLength(before);
  });

  it("refuses a file over 5 MB, by its length or by its bytes", async () => {
    const big = new Uint8Array(IMAGE_MAX_BYTES + 1);
    big.set(PNG);
    const response = await call("POST", "/api/images", { raw: big, cookie: member });
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "too_large", max: IMAGE_MAX_BYTES });
    // A streamed body has no length to check first.
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(big);
        controller.close();
      },
    });
    const streamed = await app.fetch(
      new Request(`${ORIGIN}/api/images`, {
        method: "POST",
        headers: { origin: ORIGIN, cookie: member },
        body: stream,
        duplex: "half",
      } as RequestInit),
      env,
      ctx,
    );
    expect(streamed.status).toBe(413);
  });

  it("is for signed-in people on the board's own pages", async () => {
    expect((await call("POST", "/api/images", { raw: PNG })).status).toBe(401);
    expect(
      (await call("POST", "/api/images", { raw: PNG, cookie: member, origin: "https://evil.example" })).status,
    ).toBe(403);
  });

  it("doesn't exist when uploads are off", async () => {
    const off = createApp({ auth: () => auth }, withoutImages);
    expect((await call("POST", "/api/images", { raw: PNG, cookie: member }, off)).status).toBe(404);
    const id = await upload(member);
    const response = await call("POST", "/api/posts", { body: { title: "Idea", images: [id] }, cookie: member }, off);
    expect(response.status).toBe(400);
  });

  it("is rate limited per person", async () => {
    const [{ max }] = LIMITS.upload;
    for (let i = 0; i < max; i++) await upload(member, GIF);
    const refused = await call("POST", "/api/images", { raw: GIF, cookie: member });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    // Someone else can still upload.
    await upload(admin, GIF);
  });
});

describe("privacy", () => {
  it("serves a phone photo without its GPS position or any other EXIF and XMP", async () => {
    const photo = jpegWithGps();
    expect(contains(photo, "GPSLatitude")).toBe(true);
    const id = await upload(member, photo);
    const stored = new Uint8Array(await (await env.IMAGES.get(id))!.arrayBuffer());
    const post = await postWith(member, [id]);
    const served = await read(await call("GET", post.images![0]!.url));
    for (const bytes of [stored, served]) {
      for (const marker of ["Exif", "GPS", "ns.adobe.com/xap", "Taken at home"])
        expect(contains(bytes, marker)).toBe(false);
      expect(bytes).toEqual(JPEG);
    }
  });
});

describe("posting with images", () => {
  it("attaches up to 4 of the author's uploads in order, and everyone sees them", async () => {
    const ids = [
      await upload(member, JPEG),
      await upload(member, PNG),
      await upload(member, WEBP),
      await upload(member, GIF),
    ];
    const post = await postWith(member, ids);
    expect(post.imageCount).toBe(4);
    expect(post.images).toEqual(ids.map((id) => ({ id, url: `/api/images/${id}`, width: 3, height: 2 })));
    const page = (await (await call("GET", "/api/posts")).json()) as PostPage;
    expect(page.posts[0]?.imageCount).toBe(4);

    const response = await call("GET", `/api/images/${ids[1]}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect(await read(response)).toEqual(PNG);
    expect((await call("HEAD", `/api/images/${ids[0]}`)).status).toBe(200);
  });

  it("refuses a 5th image, someone else's upload or one already used, and posts nothing", async () => {
    const mine = [
      await upload(member),
      await upload(member),
      await upload(member),
      await upload(member),
      await upload(member),
    ];
    const tooMany = await call("POST", "/api/posts", { body: { title: "Five", images: mine }, cookie: member });
    expect(tooMany.status).toBe(400);
    expect(await tooMany.json()).toEqual({
      error: "invalid",
      fields: [{ field: "images", error: "too_many", max: 4 }],
    });
    const theirs = await upload(admin);
    const stolen = await call("POST", "/api/posts", {
      body: { title: "Theirs", images: [mine[0], theirs] },
      cookie: member,
    });
    expect(stolen.status).toBe(400);
    expect(await stolen.json()).toEqual({ error: "invalid", fields: [{ field: "images", error: "invalid" }] });
    await postWith(member, [mine[0]!]);
    const reused = await call("POST", "/api/posts", { body: { title: "Again", images: [mine[0]] }, cookie: member });
    expect(reused.status).toBe(400);
    expect(((await (await call("GET", "/api/posts")).json()) as PostPage).counts.all).toBe(1);
  });

  it("serves no unattached upload, and a hidden post's images only to admins", async () => {
    const loose = await upload(member);
    expect((await call("GET", `/api/images/${loose}`, { cookie: member })).status).toBe(404);
    const id = await upload(member);
    const post = await postWith(member, [id]);
    expect((await call("PATCH", `/api/posts/${post.id}`, { body: { hidden: true }, cookie: admin })).status).toBe(200);
    expect((await call("GET", `/api/images/${id}`)).status).toBe(404);
    expect((await call("GET", `/api/images/${id}`, { cookie: member })).status).toBe(404);
    expect((await call("GET", `/api/images/${id}`, { cookie: admin })).status).toBe(200);
    const hidden = (await (await call("GET", "/api/posts?hidden=true", { cookie: admin })).json()) as PostPage;
    expect(hidden.posts[0]?.imageCount).toBe(1);
    expect((await call("GET", "/api/images/not-an-id")).status).toBe(404);
  });
});

describe("moderation", () => {
  it("lets an admin remove one image, undo it, and deletes the file once Undo has passed", async () => {
    const [keep, drop] = [await upload(member), await upload(member)];
    const post = await postWith(member, [keep, drop]);
    const path = `/api/posts/${post.id}/images/${drop}`;
    expect((await call("DELETE", path)).status).toBe(401);
    expect((await call("DELETE", path, { cookie: member })).status).toBe(403);

    const removed = await call("DELETE", path, { cookie: admin });
    expect(removed.status).toBe(200);
    const after = ((await removed.json()) as { post: PostDetail }).post;
    expect(after.images?.map((i) => i.id)).toEqual([keep]);
    expect(after.history?.[0]).toMatchObject({ kind: "image_removed", by: { displayName: "Rae T." } });
    // Not served or listed at once, for anyone; the file stays for Undo.
    expect((await call("GET", `/api/images/${drop}`, { cookie: admin })).status).toBe(404);
    expect(((await (await call("GET", "/api/posts")).json()) as PostPage).posts[0]?.imageCount).toBe(1);
    await settled();
    expect(await env.IMAGES.head(drop)).not.toBeNull();

    // Undo.
    const restored = await call("PUT", path, { cookie: admin });
    expect(restored.status).toBe(200);
    expect(((await restored.json()) as { post: PostDetail }).post.images?.map((i) => i.id)).toEqual([keep, drop]);
    expect((await call("GET", `/api/images/${drop}`)).status).toBe(200);

    // Removed again, then the Undo window passes: the next write's prune deletes the file.
    expect((await call("DELETE", path, { cookie: admin })).status).toBe(200);
    await settled();
    await env.DB.prepare("UPDATE post_images SET removed_at = removed_at - ? WHERE id = ?")
      .bind(IMAGE_DELETE_AFTER, drop)
      .run();
    expect((await call("PUT", path, { cookie: admin })).status).toBe(404);
    await call("PUT", `/api/posts/${post.id}/vote`, { cookie: admin });
    await settled();
    expect(await env.IMAGES.head(drop)).toBeNull();
    expect(await env.IMAGES.head(keep)).not.toBeNull();
    const seen = (
      (await (await call("GET", `/api/posts/${post.id}`, { cookie: admin })).json()) as { post: PostDetail }
    ).post;
    expect(seen.history?.map((e) => e.kind)).toEqual(["image_removed"]);
  });

  it("deletes unattached uploads after their expiry", async () => {
    const loose = await upload(member);
    const used = await upload(member);
    await postWith(member, [used]);
    await settled();
    expect(await env.IMAGES.head(loose)).not.toBeNull();
    await env.DB.prepare("UPDATE post_images SET created_at = created_at - ?").bind(IMAGE_UPLOAD_TTL).run();
    await upload(admin);
    await settled();
    expect(await env.IMAGES.head(loose)).toBeNull();
    expect(await env.IMAGES.head(used)).not.toBeNull();
    expect(await env.DB.prepare("SELECT 1 FROM post_images WHERE id = ?").bind(loose).first()).toBeNull();
  });

  it("keeps showing, serving and removing images after uploads are turned off", async () => {
    const id = await upload(member);
    const post = await postWith(member, [id]);
    const off = createApp({ auth: () => auth }, withoutImages);
    const shown = ((await (await call("GET", `/api/posts/${post.id}`, {}, off)).json()) as { post: PostDetail }).post;
    expect(shown.images?.map((i) => i.id)).toEqual([id]);
    expect((await call("GET", `/api/images/${id}`, {}, off)).status).toBe(200);
    expect((await call("DELETE", `/api/posts/${post.id}/images/${id}`, { cookie: admin }, off)).status).toBe(200);
  });

  it("says nothing of comments when removing or restoring an image on a board with them off", async () => {
    const id = await upload(member);
    const post = await postWith(member, [id]);
    // Left from when comments were on: a comment, and the post's comments locked.
    const commenting = createApp({ auth: () => auth }, withImages);
    const body = { body: "Me too." };
    expect((await call("POST", `/api/posts/${post.id}/comments`, { body, cookie: member }, commenting)).status).toBe(
      201,
    );
    const lock = { body: { commentsLocked: true }, cookie: admin };
    expect((await call("PATCH", `/api/posts/${post.id}`, lock, commenting)).status).toBe(200);
    const off = createApp({ auth: () => auth }, resolveConfig({ ...example, images: true, comments: false }, brandUrl));
    const path = `/api/posts/${post.id}/images/${id}`;
    for (const method of ["DELETE", "PUT"]) {
      const response = await call(method, path, { cookie: admin }, off);
      expect(response.status).toBe(200);
      const answered = ((await response.json()) as { post: PostDetail }).post;
      expect(answered).not.toHaveProperty("commentCount");
      expect(answered).not.toHaveProperty("commentsLocked");
      expect(answered).not.toHaveProperty("canComment");
    }
  });
});

describe("storage", () => {
  it("fails a board with images on and no storage, before any upload, naming the platform's fix", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const none = createApp({ auth: () => auth, storage: () => null }, withImages);
    expect((await call("GET", "/api/posts", {}, none)).status).toBe(500);
    expect(String(error.mock.calls[0]?.[0])).toBe(
      "Error: cherami: `images` is on, but the board has no file storage. Bind an R2 bucket as IMAGES in wrangler.jsonc, or turn `images` off.",
    );
    error.mockRestore();
    expect(() =>
      createHandler(
        { ...example, images: true },
        { database: {} as never, auth: null, assets: { fetch: async () => new Response() } },
      ),
    ).toThrow(
      "cherami: `images` is on, but the board has no file storage. Pass `storage`, such as s3Storage from cherami/s3 or vercelBlobStorage from cherami/vercel-blob, or turn `images` off.",
    );
  });

  it("shows no images when uploads are off and the storage is gone", async () => {
    const id = await upload(member);
    const post = await postWith(member, [id]);
    const bare = createApp({ auth: () => auth, storage: () => null }, withoutImages);
    const shown = ((await (await call("GET", `/api/posts/${post.id}`, {}, bare)).json()) as { post: PostDetail }).post;
    expect(shown).not.toHaveProperty("images");
    expect(shown).not.toHaveProperty("imageCount");
    expect(((await (await call("GET", "/api/posts", {}, bare)).json()) as PostPage).posts[0]).not.toHaveProperty(
      "imageCount",
    );
    expect((await call("GET", `/api/images/${id}`, {}, bare)).status).toBe(404);
  });
});

describe("MCP", () => {
  it("gives get_post the full addresses of a post's images", async () => {
    const id = await upload(member);
    const post = await postWith(member, [id]);
    const client = new Client({ name: "test-agent", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), {
        fetch: async (input, init) => app.fetch(new Request(input, init), env, ctx),
      }),
    );
    const result = (await client.callTool({ name: "get_post", arguments: { id: post.id } })) as CallToolResult;
    expect((result.structuredContent as { post: unknown }).post).toMatchObject({
      imageCount: 1,
      images: [{ url: `${ORIGIN}/api/images/${id}`, width: 3, height: 2 }],
    });
    await client.close();
  });
});
