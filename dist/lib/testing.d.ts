import { t as Database } from "./database-CggdUkGz.js";
import { t as FileStorage } from "./storage-PI_dOssS.js";
/**
 * The database adapter contract: every adapter must pass it. An adapter's test file calls
 * `databaseContract` with a factory that returns a fresh, empty database.
 */
interface ContractSubject {
  db: Database;
}
export declare function databaseContract(name: string, setup: () => Promise<ContractSubject>): void;
/**
 * The file storage adapter contract: every adapter must pass it. An adapter's test file calls
 * `storageContract` with a factory that returns its storage, empty or at least without the keys
 * these tests use (each starts with "contract-").
 */
interface StorageContractSubject {
  storage: FileStorage;
}
export declare function storageContract(name: string, setup: () => Promise<StorageContractSubject>): void;
export type { ContractSubject, StorageContractSubject };