// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { brandUrl, resolveConfig } from "../config/resolve";
import type { BoardConfig, CheramiConfig } from "../config/types";
import { boardRoutes } from "./app";
import { checkInputs, type BoardInputs } from "./board";

/** What a platform can pass with each request. Both are optional. */
export interface RequestContext {
  /** Keeps background work going after the response. Without it, that work runs unawaited. */
  waitUntil?(promise: Promise<unknown>): void;
  /** The client's IP address, for the per-address rate limits on sign-in and `/mcp`. */
  clientIp?: string | null;
}

/** A board on any platform: a standard Request in, a Response out. */
export type BoardHandler = (request: Request, context?: RequestContext) => Promise<Response>;

/**
 * The board as a platform-neutral handler, for a platform entry to serve: `createWorker` on
 * Cloudflare and `serve` in `cherami/node` are built on it. The config is checked once, here.
 * `inputs` are the board's database, sign-in, static files and file storage, or a function making
 * them for the resolved config.
 */
export function createHandler(
  config: CheramiConfig,
  inputs: BoardInputs | ((config: BoardConfig) => BoardInputs),
): BoardHandler {
  const board = resolveConfig(config, brandUrl);
  const routes = boardRoutes(board);
  // Fixed inputs are checked now, so a board with images on and no storage fails as it starts.
  if (typeof inputs !== "function") checkInputs(board, inputs);
  const inputsFor = typeof inputs === "function" ? inputs : () => inputs;
  return async (request, context = {}) =>
    routes.fetch(request, {
      inputs: inputsFor,
      waitUntil: context.waitUntil?.bind(context),
      clientIp: context.clientIp,
    });
}
