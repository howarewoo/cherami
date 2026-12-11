// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// `cherami/vercel-blob`: file storage in a private Vercel Blob store, through @vercel/blob (2.4 or
// later, the first with OIDC sign-in), which the host installs; a board that doesn't import this entry never needs it.
import { del, get, put } from "@vercel/blob";
import { knownLength, type FileStorage } from "./storage";

export interface VercelBlobStorageOptions {
  /**
   * The store's read-write token. Default: on Vercel, the project's OIDC token with BLOB_STORE_ID
   * (both set when the store is connected to the project); elsewhere, BLOB_READ_WRITE_TOKEN.
   */
  token?: string;
}

/** Vercel Blob deletes at most 1,000 files a request. */
const DELETE_BATCH = 1000;

/**
 * File storage in a private Vercel Blob store. Files are stored and read as private, so none has a
 * public URL: the board serves every file itself. Reads go through Vercel's cache in front of the
 * store; the board never replaces a file or reads one it deleted, so a cached copy is never stale.
 */
export function vercelBlobStorage(options: VercelBlobStorageOptions = {}): FileStorage {
  const auth = options.token ? { token: options.token } : {};
  return {
    async put(key, body, { contentType }) {
      await put(key, new Blob([body as Uint8Array<ArrayBuffer>]), {
        access: "private",
        contentType,
        addRandomSuffix: false,
        allowOverwrite: true,
        ...auth,
      });
    },
    async get(key) {
      const result = await get(key, { access: "private", ...auth });
      if (result?.statusCode !== 200) return null;
      // The SDK reports a size of 0 for a download without a Content-Length: read the header itself.
      const size = knownLength(result.headers.get("content-length"));
      return { body: result.stream, size, contentType: result.blob.contentType };
    },
    async delete(keys) {
      // A key with no file is no error.
      for (let i = 0; i < keys.length; i += DELETE_BATCH) await del(keys.slice(i, i + DELETE_BATCH), auth);
    },
  };
}
