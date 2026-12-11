// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import type { WebhookEventType } from "../host/webhook.ts";

/** The five fixed post statuses. Hosts rename them through `labels.statuses`. */
export const STATUSES = ["open", "planned", "in_progress", "done", "declined"] as const;
export type Status = (typeof STATUSES)[number];

/** Top: most votes. Trending: most votes in the last 7 days. New: newest first. */
export const SORTS = ["top", "trending", "new"] as const;
export type Sort = (typeof SORTS)[number];

/** Every visible string on the board. Any subset can be overridden in the brand config. */
export interface Labels {
  boardTitle: string;
  boardIntro: string;
  /** Status filter option for every status. */
  allStatuses: string;
  statusFilter: string;
  sortTop: string;
  sortTrending: string;
  sortNew: string;
  /** The phone sort menu's line under each sort, saying what it means. */
  sortTopHint: string;
  sortTrendingHint: string;
  sortNewHint: string;
  sortLabel: string;
  votes: { one: string; other: string };
  backToBoard: string;
  showMore: string;
  loading: string;
  emptyTitle: string;
  emptyBody: string;
  /** Shown when a status filter matches nothing. `{status}` is replaced with the status name. */
  filterEmptyTitle: string;
  filterEmptyAction: string;
  /** The board's search field: its label (read by screen readers) and the text shown while it's empty. */
  searchLabel: string;
  searchPlaceholder: string;
  /** The field's clear button, and the action in the no-results state. */
  clearSearch: string;
  /** Shown when a search matches nothing. `{query}` is the search. */
  searchEmptyTitle: string;
  searchEmptyBody: string;
  /** Announced after a search; {n} is how many posts match and {query} is the search. */
  searchCount: { one: string; other: string };
  /** Announced after a search when Show more has more to load. */
  searchCountMore: string;
  notFoundTitle: string;
  notFoundBody: string;
  loadErrorTitle: string;
  loadErrorBody: string;
  retry: string;
  skipToPosts: string;
  postedBy: string;
  statusPrefix: string;
  /**
   * @deprecated Ignored since 0.5.0: the "Powered by Cher Ami" notice has fixed text, which the
   * license requires (LICENSE, section 7(b)). The board logs a warning when it's set.
   */
  poweredBy?: string;
  statuses: Record<Status, string>;
  // Sign-in, posting and voting. {app} is the host app's name; other {placeholders} are noted.
  signIn: string;
  signInWith: string;
  signInToVote: string;
  signInToPost: string;
  signInPromptBody: string;
  notNow: string;
  account: string;
  /** The account menu's caption above the display name. */
  signedInWith: string;
  signOut: string;
  /** {name} is the display name. */
  signedIn: string;
  /**
   * The line under the header after an app opened the board signed in (a launch link), before its
   * Sign out. {name} is the display name.
   */
  launchNotice: string;
  /** What screen readers hear once after a launch sign-in. {name} is the display name. */
  launchAnnounce: string;
  signedOut: string;
  signingIn: string;
  signInAgainTitle: string;
  signInAgainBody: string;
  signInUnavailableTitle: string;
  signInUnavailableBody: string;
  dismiss: string;
  newPost: string;
  newPostTitle: string;
  titleLabel: string;
  titlePlaceholder: string;
  detailsLabel: string;
  detailsPlaceholder: string;
  optional: string;
  /** {name} is the display name. */
  postingAs: string;
  post: string;
  posting: string;
  cancel: string;
  posted: string;
  titleRequired: string;
  /** {max} is the limit and {n} the current length. */
  titleTooLong: string;
  /** {max} is the limit and {n} the current length. */
  detailsTooLong: string;
  /** {wait} is a duration such as "9 minutes". */
  postRateLimited: string;
  voteRateLimited: string;
  voteFailed: string;
  postFailed: string;
  voteFor: string;
  /** {n} is the new count. */
  voted: string;
  /** {n} is the new count. */
  unvoted: string;
  // Moderation, seen only by admins. {placeholders} are noted.
  /** An admin's role in the account menu, read by screen readers in place of the short badge. */
  adminRole: string;
  /** The short badge beside an admin's name in the account menu. */
  adminBadge: string;
  /** The Hidden filter, the Hidden badge. */
  hidden: string;
  hiddenEmptyTitle: string;
  hiddenEmptyBody: string;
  /** {title} is the post's title: the accessible name of its More menu. */
  moreFor: string;
  editPost: string;
  /** The More menu's Edit item. */
  editPostAction: string;
  hidePost: string;
  unhidePost: string;
  /** {author} is the post's author. */
  editNote: string;
  save: string;
  saving: string;
  saved: string;
  saveFailed: string;
  /** A status change or hide that couldn't be saved. */
  moderationFailed: string;
  /** {status} is the new status. */
  statusChanged: string;
  hiddenToast: string;
  unhiddenToast: string;
  undo: string;
  hiddenNoticeTitle: string;
  /**
   * {n} is the vote count and {votes} the word for it. `one` is for 1 vote and `other` for any
   * other count, 0 included. A host's plain string is used for every count.
   */
  hiddenNoticeBody: { one: string; other: string };
  refusedTitle: string;
  refusedBody: string;
  /** Who changed what, and when: {status}, {name} and {date} are filled in. */
  recordStatus: string;
  recordOpen: string;
  recordHidden: string;
  recordUnhidden: string;
  recordEdited: string;
  // Images, seen only when the host turns on image uploads. {placeholders} are noted.
  /** The New post sheet's Images field. */
  imagesLabel: string;
  addImages: string;
  /** {max} is how many images fit and {size} the largest file. */
  imagesHint: string;
  /** Added to the hint on devices with a pointer. */
  imagesPasteHint: string;
  /** The hint while files are dragged over the field. */
  imagesDrop: string;
  /** {max} is how many images fit. */
  imagesFull: string;
  /** {percent} is how much has uploaded. */
  imageUploading: string;
  imageUploaded: string;
  imageFailedShort: string;
  /** {name} is the file's name. */
  removeImage: string;
  retryUpload: string;
  /** {name} is the file's name. */
  retryUploadFor: string;
  /** {name} is the file's name and {size} the largest file. */
  imageTooLarge: string;
  /** {name} is the file's name. */
  imageWrongType: string;
  /** {name} is the file's name. */
  imageHeic: string;
  /** {max} is how many images fit and {name} the file left out. */
  imagesTooMany: string;
  /** {name} is the file's name. */
  imageFailed: string;
  /** Announced when uploads finish; {n} is how many. */
  imagesAdded: { one: string; other: string };
  /** {name} is the file's name. */
  imageRemoved: string;
  /** The Post button while uploads finish. */
  imagesStillUploading: string;
  imagesNotUploaded: string;
  /** The post page's images: their hidden heading and the list's name. */
  imagesHeading: string;
  /** Each image on the post page; {i} is its place and {n} how many. */
  openImage: string;
  /** The enlarged view and an image's menu; {i} and {n} as above. */
  viewerTitle: string;
  /** The enlarged view's count; {i} and {n} as above. */
  viewerCount: string;
  previousImage: string;
  nextImage: string;
  closeImage: string;
  /** An image's More menu; {i} is its place. */
  imageMenuFor: string;
  openFullSize: string;
  removeImageAction: string;
  imageRemovedToast: string;
  imageRestoredToast: string;
  /** {name} and {date} are filled in. */
  recordImageRemoved: string;
  /** A list row's image count; {n} is how many. */
  imagesCount: { one: string; other: string };
  /** A list row's comment count, and the count beside the Comments heading; {n} is how many visible comments. */
  commentsCount: { one: string; other: string };
  /** The post page's comments section. */
  commentsHeading: string;
  commentsEmpty: string;
  commentsShowMore: string;
  commentsLoadError: string;
  /** The comment box's label (read by screen readers) and its placeholder. */
  commentLabel: string;
  commentPlaceholder: string;
  commentSubmit: string;
  commentSending: string;
  commentRequired: string;
  /** {max} and {n} are filled in. */
  commentTooLong: string;
  /** {wait} is how long until they can comment again. */
  commentRateLimited: string;
  commentFailed: string;
  commentAdded: string;
  /** Where the box would be, for a visitor who isn't signed in; {app} is your app's name. */
  signInToComment: string;
  commentsSignInBody: string;
  /** Where the box would be, when the board's setting leaves this viewer out; {author} wrote the post. */
  commentsAuthorsOnly: string;
  commentsAdminsOnly: string;
  /** Where the box would be, on a post whose comments an admin locked. */
  commentsClosed: string;
  lockComments: string;
  unlockComments: string;
  commentsLockedToast: string;
  commentsUnlockedToast: string;
  /** A comment's More menu; {name} wrote it. */
  commentMenuFor: string;
  hideComment: string;
  unhideComment: string;
  commentHiddenToast: string;
  commentUnhiddenToast: string;
  /** Deleting your own comment: the menu item, the sheet and its button. */
  deleteCommentAction: string;
  deleteCommentTitle: string;
  deleteCommentBody: string;
  deleteComment: string;
  deletingComment: string;
  commentDeletedToast: string;
  deleteCommentFailed: string;
  /** A hidden comment's own line, for admins; {name} and {date} are filled in. */
  commentHiddenBy: string;
  /**
   * The changes among a post's comments. {name} made the change; {status} is the new status's
   * pill; {author} wrote the comment.
   */
  timelineStatus: string;
  timelineCommentsLocked: string;
  timelineCommentsUnlocked: string;
  timelineEdited: string;
  /** Changes only admins see, read with `timelineAdminOnly` after them. */
  timelineHidden: string;
  timelineUnhidden: string;
  timelineCommentHidden: string;
  timelineCommentUnhidden: string;
  timelineImageRemoved: string;
  timelineAdminOnly: string;
}

/**
 * Who may comment on posts: nobody (`false`, the default), anyone signed in, the post's author and
 * the admins, or the admins only.
 */
export type CommentsSetting = false | "signed-in" | "authors" | "admins";
/** The modes that turn comments on. */
export const COMMENT_MODES = ["signed-in", "authors", "admins"] as const;

/** Labels with a form for one and a form for more, such as `votes`. */
type PluralLabel = "votes" | "imagesAdded" | "imagesCount" | "commentsCount" | "searchCount" | "hiddenNoticeBody";

/** The note on the New post sheet: its text, then an optional link. */
export interface NewPostNote {
  text: string;
  link?: { label: string; href: string };
}

export interface BrandAsset {
  /** Path relative to the config file, or an absolute URL. */
  src: string;
  /** Optional variant for dark mode. */
  srcDark?: string;
}

/**
 * Sign-in through the host app. The host's server mints a short-lived signed token (JWT) for a
 * signed-in user and sends them back to the board with it; the board verifies it against the
 * host's published keys. The board has no accounts of its own.
 */
export interface HostConfig {
  /** The app's name in "Sign in with <app>". Defaults to the board's `name`. */
  name?: string;
  /**
   * URL of the host's JSON Web Key Set, for example "https://app.example.com/.well-known/jwks.json".
   * Required unless the board runs in the host's own Worker and an auth adapter passes the keys
   * in-process (`jwtAuth({ origin, host, keys })`).
   */
  jwksUrl?: string;
  /** Expected `iss` claim. Recommended; when unset, any issuer is accepted. */
  issuer?: string;
  /** Accepted signing algorithms. Defaults to ["RS256", "ES256"]. Shared-secret (HS*) and "none" are never accepted. */
  algorithms?: string[];
  /**
   * The host's sign-in URL. `{returnTo}` is replaced with the encoded board URL to come back to,
   * for example "https://app.example.com/sign-in?next={returnTo}".
   */
  signInUrl: string;
  /** Host user IDs (the token's `sub`) that may use admin actions. */
  adminUserIds?: string[];
  /**
   * Sign people in automatically when they open the board: on the first visit in a browser
   * session, the board asks `signInUrl` once, marked "don't prompt" (`prompt=none`), whether the
   * person is signed in to your app. Your sign-in route must answer without showing its login
   * screen, as `signInHandler` and `handoffRedirect` in `cherami/host` do. Defaults to false;
   * `cherami init` turns it on.
   */
  autoSignIn?: boolean;
}

/**
 * A webhook: the board POSTs each event to `url`, signed as Standard Webhooks define, after the
 * change is saved. See the Send webhooks guide.
 */
export interface WebhookConfig {
  /** Where to send events. Must be https, except a localhost URL for a board on localhost (dev). */
  url: string;
  /** Which events to send. Default: all of them, including events added later. */
  events?: WebhookEventType[];
  /**
   * The name of the environment variable (a Worker secret on Cloudflare) holding the signing
   * secret, such as "CHERAMI_WEBHOOK_SECRET". Never the secret itself.
   */
  secret: string;
}

/** A webhook as the board keeps it. `events` is null for all of them. */
export interface ResolvedWebhook {
  url: string;
  events: WebhookEventType[] | null;
  /** The environment variable holding its secret. */
  secret: string;
}

/** What a host writes in `cherami.config.ts`. */
export interface CheramiConfig {
  /**
   * The board's public address: its own host, such as "https://feedback.example.com", or a path on
   * an existing one, such as "https://example.com/feedback". Pages, files, the API, /mcp, the
   * session cookie and sign-in all follow it, so moving the board means changing this and its route.
   * Nothing in Cher Ami assumes a fixed domain.
   */
  url?: string;
  /**
   * The board's public origin, such as "https://feedback.example.com": the setting before `url`,
   * still accepted for a board at the root of its host. Set `url` or `origin`, not both.
   */
  origin?: string;
  /** Product name in the header, for example "Acme". */
  name: string;
  /** Quiet label beside the name, for example "Feedback". */
  label?: string;
  logo?: BrandAsset & { alt?: string };
  favicon?: string;
  /** The "back to <app>" link in the header. */
  backLink?: { label: string; href: string };
  /**
   * A short note at the top of the New post sheet, such as "Found a bug? Report it on GitHub", with
   * an optional link after the text that opens in a new tab. `link.href` must be a full http(s)
   * address. Not shown on an admin's Edit post sheet.
   */
  newPostNote?: NewPostNote;
  /** The host's theme.css: sets any of the --ca-* custom properties. Loaded after the defaults. */
  theme?: string;
  /** Optional CSS loaded last, for deeper overrides through the data-ca attributes. */
  customCss?: string;
  /**
   * Other local files to serve beside the theme, such as fonts or images it uses. Each path is
   * relative to the config file and is served from /brand/ under its file name, so theme.css can
   * load `url("./brand-sans.woff2")`. The logo, favicon, theme and custom CSS are served there already.
   */
  files?: string[];
  /** "system" (default) follows the visitor's setting. */
  colorScheme?: "system" | "light" | "dark";
  /** Sign-in through the host app. Without it the board is read-only. Requires `url` (or `origin`). */
  host?: HostConfig;
  /**
   * @deprecated Ignored since 0.5.0: every page shows the "Powered by Cher Ami" notice, which the
   * license requires (LICENSE, section 7(b)). The board logs a warning when it's set.
   */
  poweredBy?: boolean;
  /** Serve the read-only MCP server at /mcp under the board's address, so agents can read it. Defaults to true. */
  mcp?: boolean;
  /**
   * Let signed-in people attach up to 4 images to a new post. Defaults to false. Needs file
   * storage (an R2 bucket bound as IMAGES on Cloudflare); the board refuses to start without it.
   */
  images?: boolean;
  /**
   * Who can comment on posts: `"signed-in"` (anyone signed in), `"authors"` (the post's author and
   * the admins) or `"admins"` (official replies). Defaults to false: no comments anywhere.
   */
  comments?: CommentsSetting;
  /** Send signed events to your own endpoints when posts change. Default: none. See the Send webhooks guide. */
  webhooks?: WebhookConfig[];
  labels?: Partial<Omit<Labels, "statuses" | PluralLabel>> & {
    statuses?: Partial<Record<Status, string>>;
    /** Before it had a form for one vote it was one string, which still works for every count. */
    hiddenNoticeBody?: string | Partial<Labels["hiddenNoticeBody"]>;
  } & { [K in Exclude<PluralLabel, "hiddenNoticeBody">]?: Partial<Labels[K]> };
}

/** What the web app receives. Asset paths are public URLs. */
export interface PublicConfig {
  /** The path the board is served under: "" at the root of its host, or such as "/feedback". */
  basePath: string;
  name: string;
  label: string | null;
  logo: { src: string; srcDark: string | null; alt: string } | null;
  favicon: string | null;
  backLink: { label: string; href: string } | null;
  /** There only when the config sets `newPostNote`, so a board without it gets the same page as before. */
  newPostNote?: NewPostNote;
  colorScheme: "system" | "light" | "dark";
  /**
   * How to sign in through the host app, or null when the board is read-only. `origin` is the
   * board's. `auto` is there, as true, only when `host.autoSignIn` is on.
   */
  signIn: { appName: string; url: string; origin: string; auto?: true } | null;
  /** Whether the new-post sheet offers image uploads. */
  images: boolean;
  /** Who can comment. There only when comments are on, so a board without them gets the same page as before. */
  comments?: Exclude<CommentsSetting, false>;
  labels: Labels;
}

/** The verification side of `HostConfig`, never sent to the browser. */
export interface ResolvedHost {
  /** Null when the host passes its keys in-process through `jwtAuth({ keys })`. */
  jwksUrl: string | null;
  issuer: string | null;
  algorithms: string[];
  adminUserIds: string[];
}

/** Everything the Worker knows about one board: the public config plus its stylesheets. */
export interface BoardConfig extends PublicConfig {
  /** The board's origin (scheme, host and port), from `url` or `origin`; null when neither is set. */
  origin: string | null;
  /**
   * The board's address: its origin and base path, with no trailing slash, such as
   * "https://example.com/feedback". The sign-in token's audience. Null when the config sets none.
   */
  url: string | null;
  host: ResolvedHost | null;
  theme: string | null;
  customCss: string | null;
  /** Whether /mcp serves the read-only MCP server. */
  mcp: boolean;
  /** Options the config sets that no longer do anything, such as `poweredBy`; the board warns about them once. */
  ignored?: string[];
  /** There only when the config sets `webhooks`. Never sent to the browser. */
  webhooks?: ResolvedWebhook[];
}
