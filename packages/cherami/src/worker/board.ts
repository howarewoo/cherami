// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import bundledConfig from "virtual:cherami/board-config";
import type { BoardConfig } from "../config/types";
import type { AuthAdapter } from "./auth";
import { d1Database } from "./d1";
import type { Database } from "./database";
import { jwtAuth } from "./handoff";
import { r2Storage, type FileStorage } from "./storage";
import { loadWebhooks, type WebhookTarget } from "./webhooks";

/** Bindings the Worker runtime provides. Only the Cloudflare entry (`createWorker`) reads them. */
export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** Optional: the R2 bucket for image uploads (`images` in the config). */
  IMAGES?: R2Bucket;
  /**
   * Optional: the secret shared with the host app, which signs sign-in tokens with it (HS256). At
   * least 32 bytes, used as it is. Set it with `wrangler secret put CHERAMI_SECRET`, never in the config.
   */
  CHERAMI_SECRET?: string;
}

/** Serves the files `cherami build` wrote: the prebuilt UI and the brand files under /brand/. */
export interface Assets {
  fetch(request: Request): Promise<Response>;
}

/**
 * What a platform gives the board: its database, sign-in, static files and file storage. Every
 * platform entry (`createWorker`, `cherami/node`, `cherami/vercel`) builds these and passes them to
 * the board handler; a new kind of input becomes one more field here.
 */
export interface BoardInputs {
  database: Database;
  /** Sign-in. Left out: the built-in signed-token sign-in from `host` in the config. Null: none (read-only). */
  auth?: AuthAdapter | null;
  assets: Assets;
  /** Where uploaded images are kept. Needed when `images` is on; without it, posts show no images. */
  storage?: FileStorage | null;
  /**
   * The secret shared with the host app (`CHERAMI_SECRET`), for the built-in sign-in: with it, the
   * board accepts HS256 tokens signed with it. Unused when `auth` is given.
   */
  secret?: string | undefined;
  /**
   * Environment variables, for the secrets the config names by variable (`webhooks[].secret`).
   * A Worker passes its bindings; `serve` and `createFunction` pass `process.env`.
   */
  env?: Record<string, unknown> | undefined;
}

/** A board's inputs, made for its config. */
export type InputsFor = (config: BoardConfig) => BoardInputs;

export interface Board {
  config: BoardConfig;
  db: Database;
  /** Null when the board has no host sign-in (read-only). */
  auth: AuthAdapter | null;
  assets: Assets;
  /** Null when the board has no file storage; then `db` lists and serves no images. */
  storage: FileStorage | null;
  /** Where events go, with their secrets. Empty when the config has no `webhooks`. */
  webhooks: WebhookTarget[];
}

/** A Workers host's own adapters, in place of the built-in D1 database, JWT handoff and R2 storage. */
export interface Adapters {
  database?: (env: Env, config: BoardConfig) => Database;
  auth?: (env: Env, config: BoardConfig) => AuthAdapter | null;
  storage?: (env: Env, config: BoardConfig) => FileStorage | null;
}

// Throws when the config has `host` but neither a secret nor `host.jwksUrl`, or a short secret (see `jwtAuth`).
function defaultAuth({ host, url }: BoardConfig, secret: string | undefined): AuthAdapter | null {
  return host && url ? jwtAuth({ url, host, ...(secret !== undefined ? { secret } : {}) }) : null;
}

/** The Cloudflare entry's inputs: the host's adapters with `env`, or D1, R2 and the assets binding. */
export function workerInputs(env: Env, adapters: Adapters): InputsFor {
  return (config) => ({
    database: adapters.database ? adapters.database(env, config) : d1Database(env.DB),
    ...(adapters.auth ? { auth: adapters.auth(env, config) } : {}),
    assets: env.ASSETS,
    storage: adapters.storage ? adapters.storage(env, config) : env.IMAGES ? r2Storage(env.IMAGES) : null,
    // An empty value counts as unset, so a stray `CHERAMI_SECRET=` never stops a key-pair board.
    secret: env.CHERAMI_SECRET || undefined,
    env: env as unknown as Record<string, unknown>,
  });
}

/** How a board gets file storage, by platform: what the error for `images` on without it says to do. */
export const STORAGE_FIX = {
  /** createWorker */
  worker: "Bind an R2 bucket as IMAGES in wrangler.jsonc",
  /** createHandler, and serve and createFunction on it */
  handler: "Pass `storage`, such as s3Storage from cherami/s3 or vercelBlobStorage from cherami/vercel-blob",
};

/**
 * Makes the board's sign-in and webhooks, and refuses a board that can't run as configured, so it
 * fails when it starts (a Node server) or on its first request (a Worker, whose bindings come with
 * requests), not on someone's first sign-in, upload or event: built-in sign-in with nothing to
 * verify tokens with or a short secret, `images` or `comments` on without the means to keep them,
 * or a webhook without its secret. Returns the sign-in and the webhooks.
 */
export function checkInputs(
  config: BoardConfig,
  inputs: BoardInputs,
  storageFix: string = STORAGE_FIX.handler,
): { auth: AuthAdapter | null; webhooks: WebhookTarget[] } {
  // Sign-in is checked first, so a board missing both its keys and its storage names the keys.
  const auth = inputs.auth === undefined ? defaultAuth(config, inputs.secret) : inputs.auth;
  if (config.images && !inputs.storage) {
    throw new Error(
      `cherami: \`images\` is on, but the board has no file storage. ${storageFix}, or turn \`images\` off.`,
    );
  }
  if (config.images && !inputs.database.images) {
    throw new Error("cherami: `images` is on, but the database adapter doesn't store images (it has no `images`).");
  }
  if (config.comments && !inputs.database.comments) {
    throw new Error(
      "cherami: `comments` is on, but the database adapter doesn't store comments (it has no `comments`).",
    );
  }
  return { auth, webhooks: loadWebhooks(config, inputs.env) };
}

/**
 * Without file storage, a board shows no images: its posts' image records are left as they are
 * (putting the storage back brings them back), but no post lists or offers them.
 */
function withoutImages(db: Database): Database {
  const strip = <T extends { imageCount?: number; images?: unknown } | null>(post: T): T => {
    if (!post) return post;
    const { imageCount: _count, images: _images, ...rest } = post;
    return rest as T;
  };
  const { images: _images, ...rest } = db;
  return {
    ...rest,
    listPosts: async (query) => {
      const page = await db.listPosts(query);
      return { ...page, posts: page.posts.map(strip) };
    },
    getPost: async (...args) => strip(await db.getPost(...args)),
    moderatePost: async (...args) => strip(await db.moderatePost(...args)),
    createPost: async (...args) => strip(await db.createPost(...args)),
  };
}

/**
 * With comments off, a board shows none: its posts' comments are left as they are (turning
 * comments back on brings them back), but no post counts them or says they're locked.
 */
function withoutComments(db: Database): Database {
  const strip = <T extends { commentCount?: number; commentsLocked?: true } | null>(post: T): T => {
    if (!post) return post;
    const { commentCount: _count, commentsLocked: _locked, ...rest } = post;
    return rest as T;
  };
  const { comments: _comments, ...rest } = db;
  const images = db.images;
  return {
    ...rest,
    ...(images
      ? {
          images: {
            ...images,
            remove: async (...args) => strip(await images.remove(...args)),
            restore: async (...args) => strip(await images.restore(...args)),
          },
        }
      : {}),
    listPosts: async (query) => {
      const page = await db.listPosts(query);
      return { ...page, posts: page.posts.map(strip) };
    },
    getPost: async (...args) => strip(await db.getPost(...args)),
    moderatePost: async (...args) => strip(await db.moderatePost(...args)),
    createPost: async (...args) => strip(await db.createPost(...args)),
  };
}

let warnedIgnored = false;

/** Warns once that options the config sets no longer do anything, such as `poweredBy`. */
function warnIgnored(config: BoardConfig) {
  if (warnedIgnored || !config.ignored?.length) return;
  warnedIgnored = true;
  console.warn(
    `cherami: ${config.ignored.map((option) => `\`${option}\``).join(" and ")} no longer ${config.ignored.length === 1 ? "does" : "do"} anything and can be removed: every page shows the "Powered by Cher Ami" notice, which the license requires`,
  );
}

/**
 * The one place a request's board is resolved: its settings and the platform's inputs for it.
 * Today a deploy serves one board: the config a host passes to its platform entry, or in this
 * repo's dev build the one bundled at build time. A hosted version could resolve the board from
 * the request here without touching routes: it gets the request as sent, at the board's full
 * public path, before the routes take off the board's base path.
 */
export function loadBoard(inputs: InputsFor, _request: Request, hostConfig?: BoardConfig, storageFix?: string): Board {
  const config = hostConfig ?? bundledConfig;
  if (!config) throw new Error("cherami: no board config; pass your cherami.config to createWorker");
  warnIgnored(config);
  const board = inputs(config);
  const { database, assets, storage = null } = board;
  const { auth, webhooks } = checkInputs(config, board, storageFix);
  const withImages = storage ? database : withoutImages(database);
  return { config, db: config.comments ? withImages : withoutComments(withImages), auth, assets, storage, webhooks };
}
