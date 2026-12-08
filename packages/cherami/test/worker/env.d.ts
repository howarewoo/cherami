import type { D1Migration } from "@cloudflare/vitest-plugin";

declare global {
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: typeof import("../../src/worker/index");
    }
    interface Env {
      DB: D1Database;
      ASSETS: Fetcher;
      IMAGES: R2Bucket;
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
