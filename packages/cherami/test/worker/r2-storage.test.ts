// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { env } from "cloudflare:test";
import { r2Storage } from "../../src/worker/storage";
import { storageContract } from "./storage-contract";

storageContract("R2", async () => ({ storage: r2Storage(env.IMAGES) }));
