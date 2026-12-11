import { t as FileStorage } from "./storage-D9S1RYST.js";
export interface VercelBlobStorageOptions {
  /**
   * The store's read-write token. Default: on Vercel, the project's OIDC token with BLOB_STORE_ID
   * (both set when the store is connected to the project); elsewhere, BLOB_READ_WRITE_TOKEN.
   */
  token?: string;
}
/**
 * File storage in a private Vercel Blob store. Files are stored and read as private, so none has a
 * public URL: the board serves every file itself. Reads go through Vercel's cache in front of the
 * store; the board never replaces a file or reads one it deleted, so a cached copy is never stale.
 */
export declare function vercelBlobStorage(options?: VercelBlobStorageOptions): FileStorage;