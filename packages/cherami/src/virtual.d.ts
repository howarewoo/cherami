// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
declare module "virtual:cherami/board-config" {
  import type { BoardConfig } from "./config/types";
  /** The board config bundled by this repo's dev build. Package builds bundle none (undefined). */
  const config: BoardConfig | undefined;
  export default config;
}
