import { DEFAULT_LABELS } from "./defaults.ts";
import type { BoardConfig, CheramiConfig, HostConfig, PublicConfig, ResolvedHost } from "./types.ts";

const DEFAULT_ALGORITHMS = ["RS256", "ES256"];
const ASYMMETRIC = /^(RS|PS|ES)(256|384|512)$|^EdDSA$|^Ed25519$/;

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
  const origin = config.origin ? config.origin.replace(/\/+$/, "") : null;
  return {
    origin,
    host: config.host ? resolveHost(config.host, origin) : null,
    signIn:
      config.host && origin ? { appName: config.host.name ?? config.name, url: config.host.signInUrl, origin } : null,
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

function resolveHost(host: HostConfig, origin: string | null): ResolvedHost {
  if (!origin) throw new Error("cherami: `host` needs `origin`, the board's public URL (the token audience)");
  if (!host.signInUrl.includes("{returnTo}")) {
    throw new Error("cherami: `host.signInUrl` must contain {returnTo}, where the board puts its return URL");
  }
  if (!URL.canParse(host.jwksUrl)) throw new Error("cherami: `host.jwksUrl` is not a valid URL");
  const algorithms = host.algorithms ?? DEFAULT_ALGORITHMS;
  const unsafe = algorithms.filter((alg) => !ASYMMETRIC.test(alg));
  if (algorithms.length === 0 || unsafe.length > 0) {
    throw new Error(
      `cherami: \`host.algorithms\` accepts public-key algorithms only (got ${unsafe.join(", ") || "none"})`,
    );
  }
  return { jwksUrl: host.jwksUrl, issuer: host.issuer ?? null, algorithms, adminUserIds: host.adminUserIds ?? [] };
}

/** The subset of the board config sent to the browser. */
export function publicConfig(board: BoardConfig): PublicConfig {
  const { origin: _origin, host: _host, theme: _theme, customCss: _customCss, ...rest } = board;
  return rest;
}
