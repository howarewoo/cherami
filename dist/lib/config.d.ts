import { a as Labels, c as SORTS, d as Status, i as HostConfig, l as STATUSES, n as BrandAsset, o as PublicConfig, r as CheramiConfig, t as BoardConfig, u as Sort } from "./types-DConAaAV.js";
/** Type helper for `cherami.config.ts`. */
export declare function defineConfig(config: CheramiConfig): CheramiConfig;
/**
 * Resolves a host config into the board config. `assetUrl` maps a config asset path to the URL
 * it is served from (the build copies local assets under /brand/).
 */
export declare function resolveConfig(config: CheramiConfig, assetUrl?: (path: string) => string): BoardConfig;
/** The subset of the board config sent to the browser. */
export declare function publicConfig(board: BoardConfig): PublicConfig;
export declare const DEFAULT_LABELS: Labels;
export { type BoardConfig, type BrandAsset, type CheramiConfig, type HostConfig, type Labels, type PublicConfig, SORTS, STATUSES, type Sort, type Status };