// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// Image uploads through the Node and Vercel entries, with the S3 and Vercel Blob adapters: the same
// checks, privacy rules and serving as a Worker board with R2 (test/worker/images.test.ts). The S3
// bucket is a local stand-in and the Blob store an in-memory one, so no cloud service is called.
import { createClient, type Client } from "@libsql/client";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import demo from "../../../../examples/demo-host/cherami.config";
import { libsqlTarget, migrate } from "../../src/cli/migrate";
import { serve } from "../../src/node";
import { createFunction } from "../../src/vercel";
import type { AuthAdapter } from "../../src/worker/auth";
import { IMAGE_DELETE_AFTER } from "../../src/worker/database";
import { libsqlDatabase } from "../../src/worker/libsql";
import type { PostDetail } from "../../src/worker/posts";
import { s3Storage } from "../../src/worker/s3";
import { vercelBlobStorage } from "../../src/worker/vercel-blob";
import { contains, JPEG, jpegWithGps, PNG } from "../fixtures/images";
import { files, standIn } from "./blob-stand-in";
import { S3_BUCKET, S3_KEYS, S3_REGION, startS3StandIn } from "./s3-stand-in";

vi.mock("@vercel/blob", () => import("./blob-stand-in"));

const config = { ...demo, images: true };
const ORIGIN = config.origin!;
let n = 0;
const auth: AuthAdapter = {
  verifyHandoff: async (credential, now) => ({
    user: { hostUserId: credential, displayName: credential },
    tokenId: `t-${++n}`,
    expiresAt: now + 60_000,
    state: "s",
  }),
  isAdmin: (user) => user.hostUserId === "admin",
};
// The prebuilt UI's folder; these tests only call the API.
const client = mkdtempSync(join(tmpdir(), "cherami-images-"));
writeFileSync(join(client, "index.html"), "<!doctype html>\n<html><head><title>Feedback</title></head></html>\n");

let s3: Awaited<ReturnType<typeof startS3StandIn>>;
let libsql: Client;
let close: () => Promise<unknown> = async () => {};
beforeAll(async () => {
  s3 = await startS3StandIn();
});
afterEach(async () => {
  await close();
  close = async () => {};
  libsql?.close();
  vi.restoreAllMocks();
  standIn.sendLength = true;
  s3.options.sendLength = true;
});
afterAll(async () => {
  await s3.close();
  rmSync(client, { recursive: true, force: true });
});

async function migrated() {
  libsql = createClient({ url: ":memory:" });
  await migrate(libsqlTarget(libsql), "src/worker/d1/migrations");
  return libsqlDatabase(libsql);
}

/** A board on one platform: sends a request to it, and reads a stored file's bytes. */
interface Platform {
  send(path: string, init?: RequestInit): Promise<Response>;
  stored(key: string): Uint8Array | undefined;
  /** Makes the storage's downloads come without a Content-Length. */
  dropLength(): void;
}

const platforms: { name: string; start: () => Promise<Platform> }[] = [
  {
    name: "a Node server with an S3-compatible bucket",
    async start() {
      const storage = s3Storage({ endpoint: s3.endpoint, region: S3_REGION, bucket: S3_BUCKET, ...S3_KEYS });
      const board = await serve({ config, database: await migrated(), auth, storage, assets: client, port: 0 });
      close = () => board.close();
      return {
        send: (path, init) => fetch(`${board.url}${path}`, init),
        stored: (key) => {
          const object = s3.objects.get(key);
          return object && new Uint8Array(object.bytes);
        },
        dropLength: () => {
          s3.options.sendLength = false;
        },
      };
    },
  },
  {
    name: "a Vercel Function with a private Vercel Blob store",
    async start() {
      const board = createFunction({ config, database: await migrated(), auth, storage: vercelBlobStorage(), client });
      return {
        send: (path, init) => board.fetch(new Request(`https://cherami-abc123.vercel.app${path}`, init)),
        stored: (key) => files.get(key)?.bytes,
        dropLength: () => {
          standIn.sendLength = false;
        },
      };
    },
  },
];

describe.each(platforms)("images on $name", ({ start }) => {
  let board: Platform;
  const call = (method: string, path: string, options: { body?: unknown; raw?: Uint8Array; cookie?: string } = {}) => {
    const headers = new Headers({ origin: ORIGIN });
    if (options.body !== undefined) headers.set("content-type", "application/json");
    if (options.raw) headers.set("content-type", "application/octet-stream");
    if (options.cookie) headers.set("cookie", options.cookie);
    const body = options.raw ?? (options.body === undefined ? null : JSON.stringify(options.body));
    return board.send(path, { method, headers, body: body as BodyInit | null });
  };
  const signIn = async (who: string) => {
    const response = await call("POST", "/api/session", { body: { token: who, state: "s" } });
    expect(response.status).toBe(200);
    return (response.headers.get("set-cookie") ?? "").split(";")[0]!;
  };
  const upload = async (cookie: string, file: Uint8Array) => {
    const response = await call("POST", "/api/images", { raw: file, cookie });
    expect(response.status).toBe(201);
    return ((await response.json()) as { image: { id: string } }).image.id;
  };
  const postWith = async (cookie: string, images: string[]) => {
    const response = await call("POST", "/api/posts", { body: { title: "Look at this", images }, cookie });
    expect(response.status).toBe(201);
    return ((await response.json()) as { post: PostDetail }).post;
  };
  const read = async (response: Response) => new Uint8Array(await response.arrayBuffer());

  it("stores an upload without its metadata and serves it only at /api/images/<id>", async () => {
    board = await start();
    const member = await signIn("member");
    const photo = jpegWithGps();
    expect(contains(photo, "GPSLatitude")).toBe(true);
    const id = await upload(member, photo);
    expect(board.stored(id)).toEqual(JPEG);

    const post = await postWith(member, [id]);
    expect(post.images).toEqual([{ id, url: `/api/images/${id}`, width: 3, height: 2 }]);
    const shown = ((await (await call("GET", `/api/posts/${post.id}`)).json()) as { post: PostDetail }).post;
    expect(shown.images?.map((image) => image.url)).toEqual([`/api/images/${id}`]);

    const served = await call("GET", `/api/images/${id}`);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/jpeg");
    expect(served.headers.get("x-content-type-options")).toBe("nosniff");
    expect(served.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(served.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect(served.headers.get("content-length")).toBe(String(JPEG.length));
    const bytes = await read(served);
    for (const marker of ["Exif", "GPS", "ns.adobe.com/xap"]) expect(contains(bytes, marker)).toBe(false);
    expect(bytes).toEqual(JPEG);
    expect((await call("HEAD", `/api/images/${id}`)).status).toBe(200);
  });

  it("serves a file whole, without a Content-Length, when the storage can't tell its size", async () => {
    board = await start();
    const member = await signIn("member");
    const id = await upload(member, PNG);
    await postWith(member, [id]);
    board.dropLength();
    const served = await call("GET", `/api/images/${id}`);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-length")).not.toBe("0");
    expect(await read(served)).toEqual(PNG);
    expect((await call("HEAD", `/api/images/${id}`)).headers.get("content-length")).toBeNull();
  });

  it("checks each file's type from its bytes and stores nothing it refuses", async () => {
    board = await start();
    const member = await signIn("member");
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
    const response = await call("POST", "/api/images", { raw: svg, cookie: member });
    expect(response.status).toBe(415);
    expect(await response.json()).toEqual({ error: "unsupported_image" });
    const id = await upload(member, PNG);
    expect((await call("GET", `/api/images/${id}`)).status).toBe(404); // not posted yet
  });

  it("serves a hidden post's images only to admins", async () => {
    board = await start();
    const [member, admin] = [await signIn("member"), await signIn("admin")];
    const id = await upload(member, PNG);
    const post = await postWith(member, [id]);
    expect((await call("PATCH", `/api/posts/${post.id}`, { body: { hidden: true }, cookie: admin })).status).toBe(200);
    expect((await call("GET", `/api/images/${id}`)).status).toBe(404);
    expect((await call("GET", `/api/images/${id}`, { cookie: member })).status).toBe(404);
    const seen = await call("GET", `/api/images/${id}`, { cookie: admin });
    expect(seen.status).toBe(200);
    expect(await read(seen)).toEqual(PNG);
  });

  it("deletes an image's file once an admin's removal can't be undone", async () => {
    board = await start();
    const [member, admin] = [await signIn("member"), await signIn("admin")];
    const [keep, drop] = [await upload(member, PNG), await upload(member, JPEG)];
    const post = await postWith(member, [keep, drop]);
    const removed = await call("DELETE", `/api/posts/${post.id}/images/${drop}`, { cookie: admin });
    expect(removed.status).toBe(200);
    expect((await call("GET", `/api/images/${drop}`, { cookie: admin })).status).toBe(404);
    expect(board.stored(drop)).toBeDefined();

    await libsql.execute({ sql: "UPDATE post_images SET removed_at = removed_at - ?", args: [IMAGE_DELETE_AFTER] });
    await call("PUT", `/api/posts/${post.id}/vote`, { cookie: admin });
    await vi.waitFor(() => expect(board.stored(drop)).toBeUndefined());
    expect(board.stored(keep)).toBeDefined();
  });
});

describe("images on with no storage", () => {
  const database = { images: {} } as never;
  const fix =
    "cherami: `images` is on, but the board has no file storage. Pass `storage`, such as s3Storage from cherami/s3 or vercelBlobStorage from cherami/vercel-blob, or turn `images` off.";

  it("stops a Node server or Vercel Function as it starts, naming the storage option", async () => {
    await expect(serve({ config, database, auth, assets: client, port: 0 })).rejects.toThrow(fix);
    expect(() => createFunction({ config, database, auth, client })).toThrow(fix);
    expect(() => createFunction({ config, database, auth, client, storage: null })).toThrow(fix);
  });
});
