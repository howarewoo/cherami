// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// `cherami/testing`: the shared adapter contract suites, for a host testing its own adapter with
// Vitest. See test/worker/d1-database.test.ts and test/worker/r2-storage.test.ts for how the
// built-in adapters run them.
export { databaseContract, type ContractSubject } from "../test/worker/database-contract";
export { storageContract, type StorageContractSubject } from "../test/worker/storage-contract";
