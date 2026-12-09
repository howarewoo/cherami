// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// Automatic sign-in (`host.autoSignIn`): someone already signed in to the host app opens the board
// and is signed in, with no Sign in tap. On the first visit in a browser session with no board
// session, the page asks the host's sign-in route once, marked "don't prompt" (`prompt=none`). The
// host answers with a token, or with "not signed in" and no token, and never shows its login screen.
// It runs in the page, never as a server redirect: crawlers and visitors without JavaScript, /mcp and
// the API never see it. Until it knows who the viewer is, the page renders nothing, so a signed-in
// person never sees the board signed out first.
import type { PublicConfig } from "../config/types";
import { setBasePath } from "./base";
import { exchangeToken, fetchViewer, type Viewer } from "./api";
import {
  autoSignInTried,
  markAutoSignInTried,
  randomState,
  savePending,
  signInUrl,
  type Handoff,
  type Return,
} from "./auth";

/** How long the page waits on the board's API before rendering anyway, in milliseconds. */
const API_WAIT = 5000;
/** How long the host's sign-in route may take to answer the reachability check. */
const PROBE_WAIT = 3000;
// Crawlers that run JavaScript see the public board, never a redirect to the host.
const CRAWLER = /bot|crawl|spider|slurp|mediapartners|lighthouse/i;

/** How the page starts: a handoff to exchange as today, and the viewer when it's already known. */
export interface Start {
  handoff: Handoff | null;
  /** Undefined when unknown: the page asks the board as it does without automatic sign-in. */
  viewer?: Viewer | null | undefined;
}

/** The promise's value, or undefined when it fails or takes longer than `ms`. */
function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((done) => {
    const timer = setTimeout(() => done(undefined), ms);
    promise
      .then(
        (value) => done(value),
        () => done(undefined),
      )
      .finally(() => clearTimeout(timer));
  });
}

/**
 * Whether the host's sign-in route answers at all, so an app that's down never leaves the visitor
 * on a browser error page instead of the board. A HEAD request with no cookies and no return
 * address: the route answers it without signing anyone in. An opaque answer counts; a network
 * failure or a slow answer doesn't.
 */
async function reachable(template: string): Promise<boolean> {
  const url = new URL(template.replace("{returnTo}", ""));
  const probe = fetch(`${url.origin}${url.pathname}`, {
    method: "HEAD",
    mode: "no-cors",
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
  });
  return (await within(probe, PROBE_WAIT)) !== undefined;
}

/**
 * Decides how a board with automatic sign-in starts, before its first render. Resolves to null
 * when the page is leaving for the host's sign-in route. A sign-in the visitor started works as it
 * does without automatic sign-in. Automatic sign-in is tried only with no board session, nothing
 * just back from the host, no earlier try (or sign-out) this browser session, storage for the
 * tab's state, the session cookie kept, and the host reachable.
 */
export async function startAuth(config: PublicConfig, returned: Return | null): Promise<Start | null> {
  const signIn = config.signIn;
  // The API is under the board's path; App sets it too, but this runs before App.
  setBasePath(config.basePath);
  if (returned?.kind === "token") {
    if (!returned.auto) return { handoff: returned.handoff };
    // The answer to an automatic sign-in: a token that fails leaves the visitor signed out, quietly.
    const { token, state } = returned.handoff;
    return {
      handoff: null,
      viewer: await within(
        exchangeToken(token, state).catch(() => null),
        API_WAIT,
      ),
    };
  }
  const viewer = await within(fetchViewer(), API_WAIT);
  // Back from the host ("not signed in", or something this tab didn't ask for): never again now.
  if (viewer !== null || returned || !signIn?.auto) return { handoff: null, viewer };
  const signedOut: Start = { handoff: null, viewer: null };
  if (autoSignInTried(config.basePath) || CRAWLER.test(navigator.userAgent)) return signedOut;
  // Noted before anything else, so a failure anywhere below can't make it try again.
  if (!markAutoSignInTried(config.basePath)) return signedOut;
  if (!(await reachable(signIn.url))) return signedOut;
  const state = randomState();
  if (!savePending({ state, startedAt: Date.now(), intent: null, auto: true })) return signedOut;
  location.replace(signInUrl(signIn, state, true));
  return null;
}
