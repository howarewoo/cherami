// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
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
