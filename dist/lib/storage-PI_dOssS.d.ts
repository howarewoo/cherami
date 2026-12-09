/**
 * The file storage adapter: where a board keeps uploaded images, behind one small interface, the
 * way `Database` holds its rows. R2 is the built-in adapter (`r2Storage`). Every adapter must pass
 * the shared contract suite (`storageContract` in `cherami/testing`).
 *
 * Keys are the board's own random IDs, never a file name. The board checks every file before it
 * stores it, and decides who may read it; the adapter only keeps bytes.
 */
interface FileStorage {
  /** Stores a file under a key, replacing any file already there. */
  put(key: string, body: Uint8Array, options: {
    contentType: string;
  }): Promise<void>;
  /** A stored file, or null when there's none under the key. */
  get(key: string): Promise<StoredFile | null>;
  /** Deletes the files under these keys. Keys with no file are ignored. */
  delete(keys: string[]): Promise<void>;
}
interface StoredFile {
  body: ReadableStream<Uint8Array>;
  /** Bytes. */
  size: number;
  contentType: string | null;
}
/** The built-in file storage: a Cloudflare R2 bucket binding. */
declare function r2Storage(bucket: R2Bucket): FileStorage;
export { StoredFile as n, r2Storage as r, FileStorage as t };