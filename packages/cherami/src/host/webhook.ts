// SPDX-License-Identifier: MIT
// MIT, not the AGPL, so the host app that runs it isn't covered by the AGPL: see LICENSE.
// Webhooks: the events a board sends, their payload, and their signatures. Signed as Standard
// Webhooks (https://www.standardwebhooks.com/) define: HMAC-SHA256 over `<id>.<timestamp>.<body>`,
// sent in the `webhook-id`, `webhook-timestamp` and `webhook-signature` headers. Web Crypto only,
// so the board signs and `verifyWebhook` checks on Workers, Node and Vercel alike.

/** Every event a board sends. A webhook without `events` gets all of them, including later ones. */
export const WEBHOOK_EVENTS = [
  "post.created",
  "post.edited",
  "post.status_changed",
  "post.hidden",
  "post.unhidden",
  "image.removed",
  "comment.created",
  "comment.deleted",
  "comment.hidden",
  "comment.unhidden",
] as const;
export type WebhookEventType = (typeof WEBHOOK_EVENTS)[number];

type Status = "open" | "planned" | "in_progress" | "done" | "declined";

/** The post an event is about: the API's post, with its page on the board. */
export interface WebhookPost {
  id: number;
  title: string;
  details: string;
  status: Status;
  voteCount: number;
  author: { displayName: string };
  createdAt: string;
  updatedAt: string;
  /** Whether it's hidden from the board. Events for hidden posts are sent too. */
  hidden: boolean;
  /** How many images it has, not counting removed ones. Absent when it has none. */
  imageCount?: number;
  /** How many visible comments it has, on a board with comments. Absent when it has none. */
  commentCount?: number;
  /** There, as true, when an admin locked its comments. */
  commentsLocked?: true;
  /** Its images, with full URLs. A hidden post's images are served to admins only. Absent when it has none. */
  images?: Array<{ id: string; url: string; width: number; height: number }>;
  /** The post's page on the board. */
  url: string;
}

/** The comment a comment event is about. */
export interface WebhookComment {
  id: number;
  /** Plain text, up to 2,000 characters. */
  body: string;
  /** Who wrote it, with your app's ID for them and whether they're one of the board's admins. */
  author: { displayName: string; hostUserId: string; admin: boolean };
  createdAt: string;
  /** Whether an admin hid it. Events for hidden comments are sent too. */
  hidden: boolean;
}

/** Who made the change: the signed-in person, with your app's ID for them. */
export interface WebhookActor {
  displayName: string;
  /** Their user ID in your app (the sign-in token's `sub`). */
  hostUserId: string;
  /** Whether they're one of the board's admins. */
  admin: boolean;
}

/** What a webhook's POST body holds: one event, as JSON. */
export interface WebhookPayload {
  /** The event's ID, the same as its `webhook-id` header and the same on every attempt. */
  id: string;
  type: WebhookEventType;
  /** When it happened, as an ISO 8601 date. */
  timestamp: string;
  /** The board: its name and its address (`url` in its config). */
  board: { name: string; url: string };
  post: WebhookPost;
  /** On `post.status_changed`: the status before the change. */
  previousStatus?: Status;
  /** On `image.removed`: the image an admin removed. */
  image?: { id: string };
  /**
   * On comment events: the comment. On `comment.deleted`, as it was before it was deleted; on
   * `comment.hidden` and `comment.unhidden`, as it is after.
   */
  comment?: WebhookComment;
  actor: WebhookActor;
}

/** The fewest bytes a webhook secret's key may have, as Standard Webhooks recommends. */
export const MIN_WEBHOOK_KEY_BYTES = 24;
const PREFIX = "whsec_";
/** How far a signature's timestamp may be from now, in seconds, as the Standard Webhooks libraries allow. */
const TOLERANCE = 5 * 60;

/**
 * A webhook secret's key: the secret is `whsec_` (optional) and base64, and its key is the decoded
 * bytes, as every Standard Webhooks library reads it. Null when it isn't base64 or is too short.
 */
export function webhookKey(secret: string): Uint8Array | null {
  const encoded = secret.trim().replace(/^whsec_/, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 !== 0) return null;
  const key = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
  return key.length >= MIN_WEBHOOK_KEY_BYTES ? key : null;
}

const hmacKey = (key: Uint8Array) =>
  crypto.subtle.importKey("raw", key as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
const signedContent = (id: string, timestamp: number, body: string) =>
  new TextEncoder().encode(`${id}.${timestamp}.${body}`);

/**
 * The `webhook-signature` header for a message: `v1,<base64 HMAC-SHA256>`. `timestamp` is in
 * seconds, as sent in `webhook-timestamp`.
 */
export async function signWebhook(key: Uint8Array, id: string, timestamp: number, body: string): Promise<string> {
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(key), signedContent(id, timestamp, body));
  return `v1,${btoa(String.fromCharCode(...new Uint8Array(signature)))}`;
}

/** A webhook request that isn't from the board: a missing header, an old timestamp or a wrong signature. */
export class WebhookVerificationError extends Error {
  override name = "WebhookVerificationError";
}

/** The most `webhook-signature` entries checked (more are ignored), and the longest headers accepted. */
const MAX_SIGNATURES = 10;
const MAX_ID_LENGTH = 256;
const MAX_SIGNATURE_HEADER = 1024;

/** Whether two strings are equal, taking the same time wherever they differ. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

/**
 * Checks that a webhook request came from your board, and returns its event. `secret` is the
 * webhook's secret (the value of the environment variable its `secret` names). It reads the
 * request's body, so pass the request as received. Throws `WebhookVerificationError` when a
 * header is missing or too long, the timestamp is more than 5 minutes from now, or no signature
 * matches: then answer 401 and ignore the request. Any Standard Webhooks library checks the same
 * signatures. The headers are checked before the body is read, the body is signed once, and at
 * most the first 10 signatures in `webhook-signature` are compared, so a forged request costs
 * no more than a real one.
 */
export async function verifyWebhook(request: Request, secret: string): Promise<WebhookPayload> {
  const key = webhookKey(secret);
  if (!key) {
    throw new TypeError(
      `cherami/host: the webhook secret must be ${PREFIX} and base64, with at least ${MIN_WEBHOOK_KEY_BYTES} bytes`,
    );
  }
  const id = request.headers.get("webhook-id");
  const timestamp = request.headers.get("webhook-timestamp");
  const signatures = request.headers.get("webhook-signature");
  if (!id || !timestamp || !signatures) throw new WebhookVerificationError("Missing webhook headers");
  if (id.length > MAX_ID_LENGTH || signatures.length > MAX_SIGNATURE_HEADER) {
    throw new WebhookVerificationError("Webhook headers are too long");
  }
  const seconds = Number(timestamp);
  if (!/^\d{1,12}$/.test(timestamp) || Math.abs(Date.now() / 1000 - seconds) > TOLERANCE) {
    throw new WebhookVerificationError("Webhook timestamp is too old or too new");
  }
  const body = await request.text();
  const expected = await signWebhook(key, id, seconds, body);
  const matched = signatures
    .split(" ")
    .slice(0, MAX_SIGNATURES)
    .some((signature) => sameText(signature, expected));
  if (!matched) throw new WebhookVerificationError("No matching webhook signature");
  return JSON.parse(body) as WebhookPayload;
}
