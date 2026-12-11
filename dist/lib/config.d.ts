import { a as Labels, d as Sort, f as Status, i as HostConfig, l as SORTS, n as BrandAsset, o as NewPostNote, r as CheramiConfig, s as PublicConfig, t as BoardConfig, u as STATUSES } from "./types-OZCwzCkW.js";
/** Type helper for `cherami.config.ts`. */
export declare function defineConfig(config: CheramiConfig): CheramiConfig;
/**
 * Resolves a host config into the board config. `assetUrl` maps a config asset path to the URL
 * it is served from (the build copies local assets under /brand/); a path from the root of the
 * host is moved under the board's base path.
 */
export declare function resolveConfig(config: CheramiConfig, assetUrl?: (path: string) => string): BoardConfig;
/** The subset of the board config sent to the browser. */
export declare function publicConfig(board: BoardConfig): PublicConfig;
export declare const DEFAULT_LABELS: Labels;
export { type BoardConfig, type BrandAsset, type CheramiConfig, type HostConfig, type Labels, type NewPostNote, type PublicConfig, SORTS, STATUSES, type Sort, type Status };