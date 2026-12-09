// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { brandUrl, resolveConfig } from "../config/resolve";
import type { CheramiConfig } from "../config/types";
import { createApp } from "./app";
import type { Adapters, Env } from "./board";

/**
 * A host's board Worker: `export default createWorker(config)` in the host's Worker entry.
 * The config is the host's `cherami.config.ts`, checked once when the Worker starts. Local brand
 * files are served from /brand/, where `cherami build` copies them beside the prebuilt UI.
 * Pass `adapters` to replace the built-in D1 database or signed-token sign-in. It's the Cloudflare
 * entry to the same routes `createHandler` serves anywhere else.
 */
export function createWorker(config: CheramiConfig, adapters: Adapters = {}): ExportedHandler<Env> {
  const app = createApp(adapters, resolveConfig(config, brandUrl));
  return { fetch: (request, env, ctx) => app.fetch(request, env, ctx) };
}
