// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { DEFAULT_LABELS } from "./defaults.ts";
import { parseLocation, type BoardLocation } from "./location.ts";
import type { BoardConfig, CheramiConfig, HostConfig, NewPostNote, PublicConfig, ResolvedHost } from "./types.ts";

const DEFAULT_ALGORITHMS = ["RS256", "ES256"];
const ASYMMETRIC = /^(RS|PS|ES)(256|384|512)$|^EdDSA$|^Ed25519$/;

const isUrl = (path: string) => /^(https?:)?\/\//.test(path) || path.startsWith("data:");

/** Where brand files are served from: local files in the config's folder are copied here. */
const BRAND_PREFIX = "/brand/";

/**
 * The public URL of a brand asset in the config: an absolute URL stays as it is, and a local file
 * is served from /brand/ under its file name (the build copies it there).
 */
export function brandUrl(path: string): string {
  return isUrl(path) ? path : `${BRAND_PREFIX}${path.split(/[\\/]/).pop()}`;
}

/** The local files a config asks to serve from /brand/: logo, favicon, theme, custom CSS and `files`. */
export function brandFiles(config: CheramiConfig): string[] {
  const paths = [
    config.logo?.src,
    config.logo?.srcDark,
    config.favicon,
    config.theme,
    config.customCss,
    ...(config.files ?? []),
  ];
  return paths.filter((path): path is string => typeof path === "string" && !isUrl(path));
}

/** Type helper for `cherami.config.ts`. */
export function defineConfig(config: CheramiConfig): CheramiConfig {
  return config;
}

/**
 * The board's location from its config: `url`, or `origin` (the earlier setting, for a board at
 * the root of its host). Null when the config sets neither.
 */
export function configLocation(config: Pick<CheramiConfig, "url" | "origin">): BoardLocation | null {
  if (config.url !== undefined && config.origin !== undefined) {
    throw new Error("cherami: set the board's address in `url` or `origin`, not both");
  }
  if (config.url !== undefined) return parseLocation(config.url, "url");
  if (config.origin === undefined || config.origin === "") return null;
  const location = parseLocation(config.origin, "origin");
  if (location.basePath) {
    throw new Error(
      `cherami: \`origin\` can't have a path; to serve the board under one, set \`url: "${location.url}"\` instead`,
    );
  }
  return location;
}

/**
 * Resolves a host config into the board config. `assetUrl` maps a config asset path to the URL
 * it is served from (the build copies local assets under /brand/); a path from the root of the
 * host is moved under the board's base path.
 */
export function resolveConfig(config: CheramiConfig, assetUrl: (path: string) => string = (path) => path): BoardConfig {
  const labels = config.labels ?? {};
  const location = configLocation(config);
  const origin = location?.origin ?? null;
  const basePath = location?.basePath ?? "";
  const ignored = ignoredOptions(config);
  const asset = (path: string) => {
    const url = assetUrl(path);
    return url.startsWith("/") && !url.startsWith("//") ? `${basePath}${url}` : url;
  };
  return {
    origin,
    url: location?.url ?? null,
    basePath,
    host: config.host ? resolveHost(config.host, origin) : null,
    signIn:
      config.host && origin
        ? {
            appName: config.host.name ?? config.name,
            url: config.host.signInUrl,
            origin,
            // Only when on, so a board with it off gets the same page as before.
            ...(config.host.autoSignIn === true ? { auto: true as const } : {}),
          }
        : null,
    theme: config.theme ? asset(config.theme) : null,
    customCss: config.customCss ? asset(config.customCss) : null,
    mcp: config.mcp ?? true,
    ...(ignored.length > 0 ? { ignored } : {}),
    images: config.images ?? false,
    name: config.name,
    label: config.label ?? null,
    logo: config.logo
      ? {
          src: asset(config.logo.src),
          srcDark: config.logo.srcDark ? asset(config.logo.srcDark) : null,
          alt: config.logo.alt ?? "",
        }
      : null,
    favicon: config.favicon ? asset(config.favicon) : null,
    backLink: config.backLink ?? null,
    // Only when set, so a board without it gets the same page as before.
    ...(config.newPostNote ? { newPostNote: checkNewPostNote(config.newPostNote) } : {}),
    colorScheme: config.colorScheme ?? "system",
    labels: {
      ...DEFAULT_LABELS,
      ...withoutPoweredBy(labels),
      votes: { ...DEFAULT_LABELS.votes, ...labels.votes },
      imagesAdded: { ...DEFAULT_LABELS.imagesAdded, ...labels.imagesAdded },
      imagesCount: { ...DEFAULT_LABELS.imagesCount, ...labels.imagesCount },
      searchCount: { ...DEFAULT_LABELS.searchCount, ...labels.searchCount },
      hiddenNoticeBody:
        typeof labels.hiddenNoticeBody === "string"
          ? { one: labels.hiddenNoticeBody, other: labels.hiddenNoticeBody }
          : { ...DEFAULT_LABELS.hiddenNoticeBody, ...labels.hiddenNoticeBody },
      statuses: { ...DEFAULT_LABELS.statuses, ...labels.statuses },
    },
  };
}

function resolveHost(host: HostConfig, origin: string | null): ResolvedHost {
  if (!origin) throw new Error("cherami: `host` needs `url`, the board's public address (the token audience)");
  if (!host.signInUrl.includes("{returnTo}")) {
    throw new Error("cherami: `host.signInUrl` must contain {returnTo}, where the board puts its return URL");
  }
  if (host.jwksUrl !== undefined && !URL.canParse(host.jwksUrl))
    throw new Error("cherami: `host.jwksUrl` is not a valid URL");
  const algorithms = host.algorithms ?? DEFAULT_ALGORITHMS;
  const unsafe = algorithms.filter((alg) => !ASYMMETRIC.test(alg));
  if (algorithms.length === 0 || unsafe.length > 0) {
    throw new Error(
      `cherami: \`host.algorithms\` accepts public-key algorithms only (got ${unsafe.join(", ") || "none"})`,
    );
  }
  return {
    jwksUrl: host.jwksUrl ?? null,
    issuer: host.issuer ?? null,
    algorithms,
    adminUserIds: host.adminUserIds ?? [],
  };
}

/** The New post note, as written, once its link is a full http(s) address. */
function checkNewPostNote(note: NewPostNote): NewPostNote {
  const href = note.link?.href;
  if (href !== undefined && !(URL.canParse(href) && /^https?:$/.test(new URL(href).protocol))) {
    throw new Error(
      "cherami: `newPostNote.link.href` must be a full http(s) address, such as https://example.com/issues",
    );
  }
  return note;
}

/** The subset of the board config sent to the browser. */
export function publicConfig(board: BoardConfig): PublicConfig {
  const {
    origin: _origin,
    url: _url,
    host: _host,
    theme: _theme,
    customCss: _customCss,
    mcp: _mcp,
    ignored: _ignored,
    ...rest
  } = board;
  return rest;
}

/** The deprecated `labels.poweredBy`, dropped: the notice's text is fixed. */
function withoutPoweredBy<T extends { poweredBy?: string }>(labels: T): Omit<T, "poweredBy"> {
  const { poweredBy: _poweredBy, ...rest } = labels;
  return rest;
}

/** Options a config sets that no longer do anything (deprecated, kept so old configs still compile). */
function ignoredOptions(config: CheramiConfig): string[] {
  return [
    ...(config.poweredBy !== undefined ? ["poweredBy"] : []),
    ...(config.labels?.poweredBy !== undefined ? ["labels.poweredBy"] : []),
  ];
}
