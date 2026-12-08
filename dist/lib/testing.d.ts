import { t as Database } from "./database-BW_Q5gCn.js";
/**
 * The database adapter contract: every adapter must pass it. An adapter's test file calls
 * `databaseContract` with a factory that returns a fresh, empty database.
 */
interface ContractSubject {
  db: Database;
}
export declare function databaseContract(name: string, setup: () => Promise<ContractSubject>): void;
export type { ContractSubject };