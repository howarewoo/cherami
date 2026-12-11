// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { s3Storage } from "../../src/worker/s3";
import { storageContract } from "../worker/storage-contract";
import { S3_BUCKET, S3_KEYS, S3_REGION, startS3StandIn } from "./s3-stand-in";

let s3: Awaited<ReturnType<typeof startS3StandIn>>;
beforeAll(async () => {
  s3 = await startS3StandIn();
});
afterAll(() => s3.close());

const storage = () => s3Storage({ endpoint: `${s3.endpoint}/`, region: S3_REGION, bucket: S3_BUCKET, ...S3_KEYS });

storageContract("S3-compatible", async () => ({ storage: storage() }));

describe("s3Storage", () => {
  it("stores files without an ACL, so they stay as private as the bucket", async () => {
    await storage().put("private-a", new Uint8Array([1]), { contentType: "image/png" });
    const put = s3.requests.findLast((r) => r.method === "PUT");
    expect(put?.path).toBe(`/${S3_BUCKET}/private-a`);
    expect(Object.keys(put!.headers).filter((name) => name.includes("acl"))).toEqual([]);
  });

  it("deletes 1,000 keys a request, and keys with odd characters", async () => {
    const keys = Array.from({ length: 2500 }, (_, i) => `batch-${i}`);
    await storage().put("batch-2499", new Uint8Array([1]), { contentType: "image/png" });
    await storage().put("a&b<c>'\"", new Uint8Array([1]), { contentType: "image/png" });
    const before = s3.requests.length;
    await storage().delete([...keys, "a&b<c>'\""]);
    const deletes = s3.requests.slice(before);
    expect(deletes.map((r) => r.keys?.length)).toEqual([1000, 1000, 501]);
    expect(deletes.at(-1)?.keys?.at(-1)).toBe("a&b<c>'\"");
    expect(s3.objects.has("batch-2499") || s3.objects.has("a&b<c>'\"")).toBe(false);
  });

  it("throws when the bucket refuses to delete a file, or answers an error", async () => {
    await storage().put("kept", new Uint8Array([1]), { contentType: "image/png" });
    s3.undeletable.add("kept");
    await expect(storage().delete(["kept"])).rejects.toThrow(
      "cherami: the S3 bucket didn't delete every file: AccessDenied",
    );
    s3.undeletable.clear();
    const wrong = s3Storage({ endpoint: s3.endpoint, region: S3_REGION, bucket: "other-bucket", ...S3_KEYS });
    await expect(wrong.get("kept")).rejects.toThrow(
      "cherami: the S3 bucket answered 404 NoSuchBucket when reading kept",
    );
    const unsigned = s3Storage({ endpoint: s3.endpoint, region: "us-east-1", bucket: S3_BUCKET, ...S3_KEYS });
    await expect(unsigned.put("x", new Uint8Array([1]), { contentType: "image/png" })).rejects.toThrow(
      "answered 403 SignatureDoesNotMatch when storing x",
    );
  });
});
