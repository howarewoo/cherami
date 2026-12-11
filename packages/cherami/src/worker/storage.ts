// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
/**
 * The file storage adapter: where a board keeps uploaded images, behind one small interface, the
 * way `Database` holds its rows. R2 is the built-in adapter (`r2Storage`). Every adapter must pass
 * the shared contract suite (`storageContract` in `cherami/testing`).
 *
 * Keys are the board's own random IDs, never a file name. The board checks every file before it
 * stores it, and decides who may read it; the adapter only keeps bytes.
 */
export interface FileStorage {
  /** Stores a file under a key, replacing any file already there. */
  put(key: string, body: Uint8Array, options: { contentType: string }): Promise<void>;
  /** A stored file, or null when there's none under the key. */
  get(key: string): Promise<StoredFile | null>;
  /** Deletes the files under these keys. Keys with no file are ignored. */
  delete(keys: string[]): Promise<void>;
}

export interface StoredFile {
  body: ReadableStream<Uint8Array>;
  /**
   * Bytes, or null when the storage can't tell (a download sent without a length, say). The board
   * then sends the image without a Content-Length, never a wrong one.
   */
  size: number | null;
  contentType: string | null;
}

/** A Content-Length header's byte count, or null when it's missing or not a byte count. */
export function knownLength(header: string | null): number | null {
  return header !== null && /^\d+$/.test(header.trim()) ? Number(header) : null;
}

/** The built-in file storage: a Cloudflare R2 bucket binding. */
export function r2Storage(bucket: R2Bucket): FileStorage {
  return {
    async put(key, body, { contentType }) {
      await bucket.put(key, body, { httpMetadata: { contentType } });
    },
    async get(key) {
      const object = await bucket.get(key);
      if (!object) return null;
      return { body: object.body, size: object.size, contentType: object.httpMetadata?.contentType ?? null };
    },
    async delete(keys) {
      // R2 deletes at most 1,000 keys per call.
      for (let i = 0; i < keys.length; i += 1000) await bucket.delete(keys.slice(i, i + 1000));
    },
  };
}
