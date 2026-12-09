// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { beforeEach, describe, expect, it } from "vitest";
import type { FileStorage } from "../../src/worker/storage";

/**
 * The file storage adapter contract: every adapter must pass it. An adapter's test file calls
 * `storageContract` with a factory that returns its storage, empty or at least without the keys
 * these tests use (each starts with "contract-").
 */
export interface StorageContractSubject {
  storage: FileStorage;
}

const bytes = (...values: number[]) => new Uint8Array(values);
const read = async (body: ReadableStream<Uint8Array>) => new Uint8Array(await new Response(body).arrayBuffer());

export function storageContract(name: string, setup: () => Promise<StorageContractSubject>) {
  describe(`file storage adapter contract: ${name}`, () => {
    let storage: FileStorage;
    beforeEach(async () => {
      ({ storage } = await setup());
      await storage.delete(["contract-a", "contract-b", "contract-c", "contract-big"]);
    });

    it("keeps a file's bytes, size and type under its key", async () => {
      await storage.put("contract-a", bytes(0xff, 0xd8, 0xff, 0, 1, 2), { contentType: "image/jpeg" });
      const file = await storage.get("contract-a");
      expect(file).not.toBeNull();
      expect(file?.size).toBe(6);
      expect(file?.contentType).toBe("image/jpeg");
      expect(await read(file!.body)).toEqual(bytes(0xff, 0xd8, 0xff, 0, 1, 2));
    });

    it("answers null for a key with no file", async () => {
      expect(await storage.get("contract-c")).toBeNull();
    });

    it("replaces a file put again under the same key", async () => {
      await storage.put("contract-a", bytes(1, 2, 3), { contentType: "image/png" });
      await storage.put("contract-a", bytes(4, 5), { contentType: "image/gif" });
      const file = await storage.get("contract-a");
      expect(file?.contentType).toBe("image/gif");
      expect(await read(file!.body)).toEqual(bytes(4, 5));
    });

    it("keeps a 5 MB file whole", { timeout: 30_000 }, async () => {
      const big = new Uint8Array(5 * 1024 * 1024);
      for (let i = 0; i < big.length; i += 997) big[i] = i % 251;
      await storage.put("contract-big", big, { contentType: "image/png" });
      const file = await storage.get("contract-big");
      expect(file?.size).toBe(big.length);
      const digest = async (data: Uint8Array) =>
        new Uint8Array(await crypto.subtle.digest("SHA-256", data as Uint8Array<ArrayBuffer>));
      expect(await digest(await read(file!.body))).toEqual(await digest(big));
    });

    it("deletes several files at once, ignoring keys with no file", async () => {
      await storage.put("contract-a", bytes(1), { contentType: "image/png" });
      await storage.put("contract-b", bytes(2), { contentType: "image/png" });
      await storage.put("contract-c", bytes(3), { contentType: "image/png" });
      await storage.delete(["contract-a", "contract-b", "contract-missing"]);
      expect(await storage.get("contract-a")).toBeNull();
      expect(await storage.get("contract-b")).toBeNull();
      expect(await storage.get("contract-c")).not.toBeNull();
      await storage.delete([]);
    });
  });
}
