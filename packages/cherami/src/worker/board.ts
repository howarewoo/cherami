import bundledConfig from "virtual:cherami/board-config";
import type { BoardConfig } from "../config/types";
import type { AuthAdapter } from "./auth";
import { d1Database } from "./d1";
import type { Database } from "./database";
import { jwtAuth } from "./handoff";
import { r2Storage, type FileStorage } from "./storage";

/** Bindings the Worker runtime provides. Only the Cloudflare entry (`createWorker`) reads them. */
export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** Optional: the R2 bucket for image uploads (`images` in the config). */
  IMAGES?: R2Bucket;
}

/** Serves the files `cherami build` wrote: the prebuilt UI and the brand files under /brand/. */
export interface Assets {
  fetch(request: Request): Promise<Response>;
}

/**
 * What a platform gives the board: its database, sign-in and static files. Every platform entry
 * (`createWorker`, `cherami/node`) builds these and passes them to the board handler; a new kind
 * of input (file storage, say) becomes one more field here.
 */
export interface BoardInputs {
  database: Database;
  /** Sign-in. Left out: the built-in signed-token sign-in from `host` in the config. Null: none (read-only). */
  auth?: AuthAdapter | null;
  assets: Assets;
  /** Where uploaded images are kept. Needed when `images` is on; without it, posts show no images. */
  storage?: FileStorage | null;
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
}

/** A Workers host's own adapters, in place of the built-in D1 database, JWT handoff and R2 storage. */
export interface Adapters {
  database?: (env: Env, config: BoardConfig) => Database;
  auth?: (env: Env, config: BoardConfig) => AuthAdapter | null;
  storage?: (env: Env, config: BoardConfig) => FileStorage | null;
}

// Throws when the config has `host` but no `host.jwksUrl` (see `jwtAuth`).
function defaultAuth({ host, origin }: BoardConfig): AuthAdapter | null {
  return host && origin ? jwtAuth({ origin, host }) : null;
}

/** The Cloudflare entry's inputs: the host's adapters with `env`, or D1, R2 and the assets binding. */
export function workerInputs(env: Env, adapters: Adapters): InputsFor {
  return (config) => ({
    database: adapters.database ? adapters.database(env, config) : d1Database(env.DB),
    ...(adapters.auth ? { auth: adapters.auth(env, config) } : {}),
    assets: env.ASSETS,
    storage: adapters.storage ? adapters.storage(env, config) : env.IMAGES ? r2Storage(env.IMAGES) : null,
  });
}

/**
 * Refuses a board that has `images` on without the means to keep them, so it fails when it
 * starts (a Node server) or on its first request (a Worker, whose bindings come with requests),
 * not on someone's first upload.
 */
export function checkInputs(config: BoardConfig, inputs: BoardInputs) {
  if (!config.images) return;
  if (!inputs.storage) {
    throw new Error(
      "cherami: `images` is on, but the board has no file storage. On Cloudflare, bind an R2 bucket as IMAGES in wrangler.jsonc; Node and Vercel hosts can't store images yet. Or turn `images` off.",
    );
  }
  if (!inputs.database.images) {
    throw new Error("cherami: `images` is on, but the database adapter doesn't store images (it has no `images`).");
  }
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
 * The one place a request's board is resolved: its settings and the platform's inputs for it.
 * Today a deploy serves one board: the config a host passes to its platform entry, or in this
 * repo's dev build the one bundled at build time. A hosted version could resolve the board from
 * the request here without touching routes.
 */
export function loadBoard(inputs: InputsFor, _request: Request, hostConfig?: BoardConfig): Board {
  const config = hostConfig ?? bundledConfig;
  if (!config) throw new Error("cherami: no board config; pass your cherami.config to createWorker");
  const board = inputs(config);
  const { database, auth, assets, storage = null } = board;
  // Sign-in is checked first, so a board missing both its keys and its storage names the keys.
  const signIn = auth === undefined ? defaultAuth(config) : auth;
  checkInputs(config, board);
  return { config, db: storage ? database : withoutImages(database), auth: signIn, assets, storage };
}
