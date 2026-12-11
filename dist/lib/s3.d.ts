import { t as FileStorage } from "./storage-D9S1RYST.js";
export interface S3StorageOptions {
  /**
   * The service's S3 API address, without the bucket: https://s3.us-east-1.amazonaws.com,
   * https://<account-id>.r2.cloudflarestorage.com or http://localhost:9000, say.
   */
  endpoint: string;
  /** The bucket's region, like us-east-1; "auto" for R2 and Tigris. */
  region: string;
  /** The bucket, kept private: the board serves every file itself. */
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}
/**
 * File storage in an S3-compatible bucket, addressed path-style (`<endpoint>/<bucket>/<key>`).
 * Files are written without an ACL, so they stay as private as the bucket.
 */
export declare function s3Storage(options: S3StorageOptions): FileStorage;