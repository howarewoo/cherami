import { env } from "cloudflare:test";
import { r2Storage } from "../../src/worker/storage";
import { storageContract } from "./storage-contract";

storageContract("R2", async () => ({ storage: r2Storage(env.IMAGES) }));
