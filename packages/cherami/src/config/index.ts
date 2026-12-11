// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
export { defineConfig, publicConfig, resolveConfig } from "./resolve.ts";
export { DEFAULT_LABELS } from "./defaults.ts";
export { SORTS, STATUSES } from "./types.ts";
export type {
  BoardConfig,
  BrandAsset,
  CheramiConfig,
  HostConfig,
  Labels,
  NewPostNote,
  PublicConfig,
  Sort,
  Status,
  WebhookConfig,
} from "./types.ts";
