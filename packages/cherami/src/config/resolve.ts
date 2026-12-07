import { DEFAULT_LABELS } from "./defaults.ts";
import type { BoardConfig, CheramiConfig, PublicConfig } from "./types.ts";

/** Type helper for `cherami.config.ts`. */
export function defineConfig(config: CheramiConfig): CheramiConfig {
  return config;
}

/**
 * Resolves a host config into the board config. `assetUrl` maps a config asset path to the URL
 * it is served from (the build copies local assets under /brand/).
 */
export function resolveConfig(config: CheramiConfig, assetUrl: (path: string) => string = (path) => path): BoardConfig {
  const labels = config.labels ?? {};
  return {
    origin: config.origin ? config.origin.replace(/\/+$/, "") : null,
    theme: config.theme ? assetUrl(config.theme) : null,
    customCss: config.customCss ? assetUrl(config.customCss) : null,
    name: config.name,
    label: config.label ?? null,
    logo: config.logo
      ? {
          src: assetUrl(config.logo.src),
          srcDark: config.logo.srcDark ? assetUrl(config.logo.srcDark) : null,
          alt: config.logo.alt ?? "",
        }
      : null,
    favicon: config.favicon ? assetUrl(config.favicon) : null,
    backLink: config.backLink ?? null,
    colorScheme: config.colorScheme ?? "system",
    poweredBy: config.poweredBy ?? true,
    labels: {
      ...DEFAULT_LABELS,
      ...labels,
      votes: { ...DEFAULT_LABELS.votes, ...labels.votes },
      statuses: { ...DEFAULT_LABELS.statuses, ...labels.statuses },
    },
  };
}

/** The subset of the board config sent to the browser. */
export function publicConfig(board: BoardConfig): PublicConfig {
  const { origin: _origin, theme: _theme, customCss: _customCss, ...rest } = board;
  return rest;
}
