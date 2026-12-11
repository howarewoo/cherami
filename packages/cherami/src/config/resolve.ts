// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { WEBHOOK_EVENTS, type WebhookEventType } from "../host/webhook.ts";
import { DEFAULT_LABELS } from "./defaults.ts";
import { parseLocation, type BoardLocation } from "./location.ts";
import type {
  BoardConfig,
  CheramiConfig,
  CommentsSetting,
  HostConfig,
  NewPostNote,
  PublicConfig,
  ResolvedHost,
  ResolvedWebhook,
  WebhookConfig,
} from "./types.ts";
import { COMMENT_MODES } from "./types.ts";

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
    // Only when set, so a board without webhooks has the same config as before.
    ...(config.webhooks !== undefined ? { webhooks: resolveWebhooks(config.webhooks, location) } : {}),
    images: config.images ?? false,
    // Only when on, so a board without comments has the same config as before.
    ...(config.comments !== undefined && config.comments !== false ? { comments: checkComments(config.comments) } : {}),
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
      commentsCount: { ...DEFAULT_LABELS.commentsCount, ...labels.commentsCount },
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

/** The `comments` setting, when it's one of the modes. */
function checkComments(comments: unknown): Exclude<CommentsSetting, false> {
  if (!(COMMENT_MODES as readonly unknown[]).includes(comments)) {
    throw new Error(
      `cherami: \`comments\` must be false, "signed-in", "authors" or "admins" (got ${JSON.stringify(comments)})`,
    );
  }
  return comments as Exclude<CommentsSetting, false>;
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

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * The config's webhooks, checked: each `url` is https (or, for a board on localhost in dev, a
 * localhost URL over http), `events` are known ones, and `secret` names an environment variable.
 * Errors name the webhook by its place in the list and its URL's host.
 */
function resolveWebhooks(webhooks: WebhookConfig[], board: BoardLocation | null): ResolvedWebhook[] {
  if (!Array.isArray(webhooks)) throw new Error("cherami: `webhooks` must be a list, such as [{ url, secret }]");
  const local = board !== null && LOOPBACK.has(new URL(board.origin).hostname);
  return webhooks.map((webhook, index) => {
    const parsed = typeof webhook?.url === "string" && URL.canParse(webhook.url) ? new URL(webhook.url) : null;
    const name = `\`webhooks[${index}]\`${parsed ? ` (${parsed.host})` : ""}`;
    if (!parsed || !/^https?:$/.test(parsed.protocol)) {
      throw new Error(
        `cherami: ${name} needs a \`url\`, a full https address such as https://hooks.example.com/cherami`,
      );
    }
    if (parsed.username || parsed.password) {
      throw new Error(`cherami: ${name} can't have a user name or password in its \`url\``);
    }
    if (parsed.protocol !== "https:" && !(local && LOOPBACK.has(parsed.hostname))) {
      throw new Error(
        `cherami: ${name} must use https. Only a board on localhost can send to a localhost URL over http, for development.`,
      );
    }
    const secret = webhook.secret;
    if (typeof secret !== "string" || !ENV_NAME.test(secret)) {
      throw new Error(
        `cherami: ${name} needs \`secret\`, the name of the environment variable holding its secret, such as "CHERAMI_WEBHOOK_SECRET", never the secret itself`,
      );
    }
    let events: WebhookEventType[] | null = null;
    if (webhook.events !== undefined) {
      const known = WEBHOOK_EVENTS as readonly unknown[];
      const unknown = Array.isArray(webhook.events) ? webhook.events.filter((event) => !known.includes(event)) : [];
      if (!Array.isArray(webhook.events) || webhook.events.length === 0 || unknown.length > 0) {
        const problem = unknown.length ? `has unknown \`events\` (${unknown.join(", ")})` : "has no `events`";
        throw new Error(
          `cherami: ${name} ${problem}. List some of ${WEBHOOK_EVENTS.join(", ")}, or leave \`events\` out for all of them.`,
        );
      }
      events = [...new Set(webhook.events)];
    }
    return { url: parsed.href, events, secret };
  });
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
    webhooks: _webhooks,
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
