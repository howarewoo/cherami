// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// Webhooks: after a change is saved, the board POSTs a signed event to each webhook subscribed to
// it. Every event goes through `emit`; a new kind of event is one more name in `WEBHOOK_EVENTS`
// (src/host/webhook.ts) and one `emit` call where the change is saved. Delivery is best effort: it
// runs after the response, in the platform's `waitUntil` (unawaited where there's none), so a
// request never waits on or fails because of a webhook.
import type { BoardConfig, Status } from "../config/types";
import {
  signWebhook,
  webhookKey,
  MIN_WEBHOOK_KEY_BYTES,
  type WebhookActor,
  type WebhookComment,
  type WebhookEventType,
  type WebhookPayload,
  type WebhookPost,
} from "../host/webhook";
import type { PostDetail } from "./posts";

/** A webhook ready to send: its config with its secret's key, read from the environment. */
export interface WebhookTarget {
  url: string;
  /** The URL's host, for log lines and errors: never its path or query, which may carry a token. */
  host: string;
  events: readonly WebhookEventType[] | null;
  key: Uint8Array;
}

/**
 * The config's webhooks with their secrets from `env`, the environment variables (a Worker's
 * bindings). Throws, naming the webhook, when a secret is missing or isn't a usable key, so the
 * board fails when it starts (on a Worker, on its first request) rather than at its first event.
 */
export function loadWebhooks(config: BoardConfig, env: Record<string, unknown> | undefined): WebhookTarget[] {
  return (config.webhooks ?? []).map((webhook, index) => {
    const host = new URL(webhook.url).host;
    const name = `\`webhooks[${index}]\` (${host})`;
    const value = env?.[webhook.secret];
    if (typeof value !== "string" || value.trim() === "") {
      throw new Error(
        `cherami: ${name} needs its secret in the ${webhook.secret} environment variable, which isn't set. Set it as a secret, never in the config.`,
      );
    }
    const key = webhookKey(value);
    if (!key) {
      throw new Error(
        `cherami: ${name} has a secret in ${webhook.secret} that isn't a webhook secret. Use whsec_ and at least ${MIN_WEBHOOK_KEY_BYTES} random bytes in base64, as the Send webhooks guide shows.`,
      );
    }
    return { url: webhook.url, host, events: webhook.events, key };
  });
}

/** One event, before the board adds its ID, time and address. */
export interface WebhookEvent {
  type: WebhookEventType;
  post: PostDetail;
  actor: WebhookActor;
  previousStatus?: Status;
  image?: { id: string };
  comment?: WebhookComment;
}

/** The post as an event carries it: the API's post, without one viewer's vote or the admin record, with full URLs. */
function webhookPost(post: PostDetail, boardUrl: string): WebhookPost {
  const { voted: _voted, moderation: _moderation, history: _history, canComment: _can, hidden, images, ...rest } = post;
  return {
    ...rest,
    hidden: hidden ?? false,
    ...(images ? { images: images.map((image) => ({ ...image, url: `${boardUrl}${image.url}` })) } : {}),
    url: `${boardUrl}/posts/${post.id}`,
  };
}

/** An event's JSON body. `board.url` is the board's address, with no trailing slash. */
function webhookPayload(
  event: WebhookEvent,
  board: { name: string; url: string },
  id: string,
  now: number,
): WebhookPayload {
  const { type, post, actor, previousStatus, image, comment } = event;
  return {
    id,
    type,
    timestamp: new Date(now).toISOString(),
    board,
    post: webhookPost(post, board.url),
    ...(previousStatus !== undefined ? { previousStatus } : {}),
    ...(image !== undefined ? { image } : {}),
    ...(comment !== undefined ? { comment } : {}),
    actor: { displayName: actor.displayName, hostUserId: actor.hostUserId, admin: actor.admin },
  };
}

/**
 * Sends an event to every webhook subscribed to it, after the response: through `waitUntil`
 * where the platform has it, unawaited otherwise. Does nothing when no webhook wants it. Returns
 * the delivery, which never rejects, for work already running after the response to wait for.
 */
export function emit(
  targets: readonly WebhookTarget[],
  event: WebhookEvent,
  board: { name: string; url: string },
  waitUntil?: (promise: Promise<unknown>) => void,
): Promise<unknown> {
  const subscribed = targets.filter((target) => target.events === null || target.events.includes(event.type));
  if (!subscribed.length) return Promise.resolve();
  const id = `msg_${crypto.randomUUID().replaceAll("-", "")}`;
  const body = JSON.stringify(webhookPayload(event, board, id, Date.now()));
  // Started here, so it runs with or without `waitUntil`. Each delivery logs its own failure and never rejects.
  const sending = Promise.all(subscribed.map((target) => deliver(target, id, event.type, body)));
  waitUntil?.(sending);
  return sending;
}

/** Attempts per delivery, the wait before each retry, and each attempt's timeout, in milliseconds. */
const ATTEMPTS = 3;
const RETRY_DELAYS = [500, 1500];
const ATTEMPT_TIMEOUT = 10_000;

/**
 * POSTs one event to one webhook: up to 3 attempts, with the same `webhook-id` on each, signed
 * afresh with that attempt's time. A 2xx answer is delivered; anything else, a redirect, a timeout
 * or a network error is retried, then logged with the event's ID. Never rejects.
 */
async function deliver(target: WebhookTarget, id: string, type: WebhookEventType, body: string): Promise<void> {
  let failure = "";
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    if (attempt > 1) await new Promise((done) => setTimeout(done, RETRY_DELAYS[attempt - 2]));
    try {
      const timestamp = Math.floor(Date.now() / 1000);
      const response = await fetch(target.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": "Cher Ami webhooks",
          "webhook-id": id,
          "webhook-timestamp": String(timestamp),
          "webhook-signature": await signWebhook(target.key, id, timestamp, body),
        },
        body,
        // A redirect isn't followed: the event goes only where the config says.
        redirect: "manual",
        signal: AbortSignal.timeout(ATTEMPT_TIMEOUT),
      });
      // The answer's body is never read.
      await response.body?.cancel().catch(() => {});
      if (response.status >= 200 && response.status < 300) return;
      failure = `status ${response.status}`;
    } catch (error) {
      failure = error instanceof Error && error.name === "TimeoutError" ? "no answer in 10 seconds" : String(error);
    }
  }
  console.error(`cherami: webhook ${type} ${id} to ${target.host} failed after ${ATTEMPTS} attempts: ${failure}`);
}
