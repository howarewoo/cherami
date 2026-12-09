// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ApiError,
  exchangeLaunch,
  exchangeToken,
  fetchViewer,
  signOut as requestSignOut,
  vote,
  type Viewer,
} from "./api";
import { onBoard } from "./base";
import { SignInSheet } from "./components/SignInSheet";
import { cookieScope } from "../config/location";
import type { PublicConfig } from "../config/types";
import { useConfig } from "./config-context";
import { fill, fillName } from "./format";
import { parseRoute } from "./router";

/** What a visitor was doing when they were sent to sign in; finished when they come back. */
type Intent = { vote: number };

/**
 * A sign-in this tab started: a one-time random state, sent to the host inside the return URL,
 * and what the visitor was doing. A token that comes back is exchanged only if it carries this
 * tab's state (login CSRF protection), and the host signs the same state into the token.
 */
export interface PendingSignIn {
  state: string;
  startedAt: number;
  intent: Intent | null;
  /** An automatic sign-in (`host.autoSignIn`): the board asked the host "don't prompt". */
  auto: boolean;
}
const PENDING_KEY = "cherami:sign-in";
/** The return URL's query parameter that carries the state through the host. */
export const STATE_PARAM = "cherami_state";
const PENDING_TTL = 10 * 60_000;
/** The sign-in URL's "don't prompt" mark, `prompt=none`, as `cherami/host` reads it. */
const PROMPT_PARAM = "prompt";
/** The host's answer to a "don't prompt" sign-in when nobody is signed in: `#error=login_required`. */
const NOT_SIGNED_IN = "login_required";

/** A token returned for a sign-in this tab started. */
export interface Handoff {
  token: string;
  state: string;
  intent: Intent | null;
}

/**
 * The line under the header after an app opened the board signed in with a launch link: who it
 * signed in, and whether they've posted or voted since (the next page view then removes it). Kept
 * per tab in session storage, so a reload keeps it and a new tab doesn't inherit it.
 */
export interface LaunchBanner {
  name: string;
  acted: boolean;
}
const LAUNCH_BANNER_KEY = "cherami:launch-banner";
/** The fragment parameter a launch link carries its token in, as `cherami/host` writes it. */
const LAUNCH_PARAM = "launch";

function readBanner(): LaunchBanner | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(LAUNCH_BANNER_KEY) ?? "null") as Partial<LaunchBanner> | null;
    return typeof value?.name === "string" ? { name: value.name, acted: value.acted === true } : null;
  } catch {
    return null;
  }
}

function saveBanner(banner: LaunchBanner | null) {
  try {
    if (banner) sessionStorage.setItem(LAUNCH_BANNER_KEY, JSON.stringify(banner));
    else sessionStorage.removeItem(LAUNCH_BANNER_KEY);
  } catch {
    // Without storage the banner lasts for this page only.
  }
}

/**
 * Reads a launch token (`#launch=…`, from an app's launch link) and removes it from the address
 * bar at once, before anything else can read or share it, so it never stays in history. A page
 * that isn't one of the board's becomes the board's home. Called at start-up, before the first
 * render and before automatic sign-in, and when the fragment changes.
 */
export function takeLaunch(): string | null {
  const token = new URLSearchParams(location.hash.slice(1)).get(LAUNCH_PARAM);
  if (token === null) return null;
  const page = parseRoute(location).page === "not-found" ? onBoard("/") : `${location.pathname}${location.search}`;
  history.replaceState(history.state, "", page);
  return token || null;
}

export type Notice = "progress" | "again" | "unavailable" | "refused" | null;

/** A toast's optional action, such as Undo after hiding a post. */
export interface ToastAction {
  label: string;
  run: () => void;
}

interface Auth {
  /** Null for a visitor without a session. */
  viewer: Viewer | null;
  /** Changes on sign-in and sign-out, so lists reload with the viewer's votes. */
  generation: number;
  /** False when the board has no host sign-in configured (read-only). */
  available: boolean;
  appName: string;
  notice: Notice;
  dismissNotice: () => void;
  retrySignIn: () => void;
  /** Goes to the host's sign-in page, which sends the visitor back here with a token. */
  startSignIn: (intent?: Intent) => void;
  /** Opens the "Sign in to vote" or "Sign in to post" sheet. */
  promptSignIn: (reason: "vote" | "post", intent?: Intent) => void;
  /** Ends the session. `focusSignIn` puts focus on the header's Sign in once it shows. */
  signOut: (options?: { focusSignIn?: boolean }) => Promise<void>;
  /** True once after a sign-out asked for focus on Sign in (`signOut({ focusSignIn })`). */
  takeFocusSignIn: () => boolean;
  /** After a launch sign-in: who it signed in, until × or the page after a post or vote. */
  launchBanner: LaunchBanner | null;
  dismissLaunchBanner: () => void;
  /** A post or vote went through: the next page view removes the launch banner. */
  notePostOrVote: () => void;
  /** The board moved to another page. */
  notePageView: () => void;
  /** A write answered 401: the session ended. */
  sessionEnded: () => void;
  /**
   * An admin action answered 403: the viewer isn't an admin any more (for example, they were
   * removed from the config). Admin controls go away and a notice says why.
   */
  adminRefused: () => void;
  /** A short message near the bottom of the page; with an action it stays 6 seconds instead of 4. */
  toast: (text: string, action?: ToastAction) => void;
  /** Reads a message to screen readers (the page's polite live region). */
  announce: (text: string) => void;
}

const AuthContext = createContext<Auth | null>(null);

export function useAuth(): Auth {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error("useAuth needs an AuthProvider");
  return auth;
}

export function randomState() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function takePending(): PendingSignIn | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? "null") as Partial<PendingSignIn> | null;
    sessionStorage.removeItem(PENDING_KEY);
    if (typeof value?.state !== "string" || typeof value.startedAt !== "number") return null;
    const id = value.intent?.vote;
    const intent = typeof id === "number" && Number.isSafeInteger(id) ? { vote: id } : null;
    return { state: value.state, startedAt: value.startedAt, intent, auto: value.auto === true };
  } catch {
    return null;
  }
}

/**
 * Automatic sign-in is tried once per browser session, across the board's tabs: a session cookie
 * (no expiry, so the browser drops it when it closes) on the board's own host and path, set by the
 * page and never read by the server. A per-tab store would try again in every new tab.
 */
const AUTO_TRIED_COOKIE = "cherami_auto_sign_in";

/** Whether automatic sign-in was tried, or the visitor signed out, in this browser session. */
export function autoSignInTried(basePath: string): boolean {
  const { name } = cookieScope(AUTO_TRIED_COOKIE, basePath);
  return document.cookie.split(";").some((part) => part.trim().split("=")[0] === name);
}

/** Notes that automatic sign-in was tried. False when the browser didn't keep the cookie. */
export function markAutoSignInTried(basePath: string): boolean {
  const { name, path } = cookieScope(AUTO_TRIED_COOKIE, basePath);
  try {
    document.cookie = `${name}=1; Path=${path}; Secure; SameSite=Lax`;
  } catch {
    return false;
  }
  return autoSignInTried(basePath);
}

/** Keeps a sign-in this tab is starting. False without session storage: its answer couldn't be matched. */
export function savePending(pending: PendingSignIn): boolean {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
    return true;
  } catch {
    return false;
  }
}

/**
 * The host's sign-in URL for a sign-in this tab started: `{returnTo}` is this page on the board's
 * own address, path and query kept, with the state. `noPrompt` marks it "don't prompt".
 */
export function signInUrl(signIn: NonNullable<PublicConfig["signIn"]>, state: string, noPrompt = false): string {
  // Always come back to the board's own origin, carrying this sign-in's state.
  const returnTo = new URL(`${location.pathname}${location.search}`, signIn.origin);
  returnTo.searchParams.set(STATE_PARAM, state);
  const url = signIn.url.replace("{returnTo}", encodeURIComponent(returnTo.href));
  if (!noPrompt) return url;
  const marked = new URL(url);
  marked.searchParams.set(PROMPT_PARAM, "none");
  return marked.href;
}

/**
 * What came back from the host to this page: a token for a sign-in this tab started (`auto` when
 * it answered an automatic sign-in), the host's "not signed in" for this tab's automatic sign-in,
 * or something this tab didn't ask for, dropped unused.
 */
export type Return =
  | { kind: "token"; handoff: Handoff; auto: boolean }
  | { kind: "not-signed-in" }
  | { kind: "ignored" };

function takeReturned(now: number, notSignedIn: boolean): Return | null {
  const url = new URL(location.href);
  const fragment = new URLSearchParams(url.hash.slice(1));
  const token = fragment.get("token");
  const answered = Boolean(token) || (notSignedIn && fragment.get("error") === NOT_SIGNED_IN);
  const state = url.searchParams.get(STATE_PARAM);
  if (!token && state === null) return null;
  url.searchParams.delete(STATE_PARAM);
  history.replaceState(history.state, "", `${url.pathname}${url.search}${answered ? "" : url.hash}`);
  if (!answered) return { kind: "ignored" };
  const pending = takePending();
  const fresh = pending !== null && now >= pending.startedAt && now - pending.startedAt <= PENDING_TTL;
  // Bound to this tab's state: a forged "not signed in" can only stop one automatic sign-in.
  if (!fresh || !state || pending.state !== state) return { kind: "ignored" };
  if (!token) return pending.auto ? { kind: "not-signed-in" } : { kind: "ignored" };
  return { kind: "token", handoff: { token, state, intent: pending.intent }, auto: pending.auto };
}

/**
 * Reads the handoff token (`#token=…`) and the state (`?cherami_state=…`) and removes both from
 * the address bar, so the token never stays in history. Returns the token only when this tab
 * started that sign-in in the last 10 minutes; any other token is dropped without being
 * exchanged. Called at start-up, before the first render, and when the fragment changes.
 */
export function takeHandoff(now = Date.now()): Handoff | null {
  const returned = takeReturned(now, false);
  return returned?.kind === "token" ? returned.handoff : null;
}

/**
 * `takeHandoff` for a board with automatic sign-in: it also reads and removes the host's
 * "not signed in" (`#error=login_required`), and says what came back.
 */
export function takeReturn(now = Date.now()): Return | null {
  return takeReturned(now, true);
}

type HandoffOutcome = { viewer: Viewer } | { notice: "again" | "unavailable" };
/** A sign-in to exchange: a handoff token for this tab's sign-in, or a launch link's token. */
type Attempt = { kind: "handoff"; handoff: Handoff } | { kind: "launch"; token: string };

/**
 * Exchanges a token for a session. After a handoff it finishes what the visitor was doing (a vote).
 */
async function complete(attempt: Attempt): Promise<HandoffOutcome> {
  try {
    if (attempt.kind === "launch") return { viewer: await exchangeLaunch(attempt.token) };
    const { handoff } = attempt;
    const viewer = await exchangeToken(handoff.token, handoff.state);
    if (handoff.intent) await vote(handoff.intent.vote, true).catch(() => undefined);
    return { viewer };
  } catch (error) {
    // 503 (the host's keys couldn't be fetched) or a network failure: the token is still unused.
    if (!(error instanceof ApiError) || error.status === 503) return { notice: "unavailable" };
    return { notice: "again" };
  }
}

export function AuthProvider(props: {
  children: ReactNode;
  announce: (text: string) => void;
  /** A handoff token from the URL, for a sign-in this tab started (see `takeHandoff`). */
  handoff: Handoff | null;
  /** A launch link's token from the URL (see `takeLaunch`). */
  launch?: string | null | undefined;
  /** The viewer, when the page found it before the first render (automatic sign-in does). */
  viewer?: Viewer | null | undefined;
}) {
  const { children, announce, handoff } = props;
  const launch = props.launch ?? null;
  const config = useConfig();
  const { labels } = config;
  const appName = config.signIn?.appName ?? config.name;
  const [viewer, setViewer] = useState<Viewer | null>(props.viewer ?? null);
  const knownViewer = props.viewer !== undefined;
  const [generation, setGeneration] = useState(0);
  const [notice, setNotice] = useState<Notice>(handoff || launch ? "progress" : null);
  // A page load after a post or vote is the page view that removes the launch banner.
  const [banner, setBanner] = useState<LaunchBanner | null>(() => {
    const stored = readBanner();
    if (stored?.acted) saveBanner(null);
    return stored?.acted ? null : stored;
  });
  const changeBanner = useCallback((next: LaunchBanner | null) => {
    saveBanner(next);
    setBanner(next);
  }, []);
  const focusSignIn = useRef(false);
  const [prompt, setPrompt] = useState<{ reason: "vote" | "post"; intent?: Intent } | null>(null);
  const [toastState, setToast] = useState<{ text: string; id: number; action: ToastAction | null } | null>(null);
  const pendingAttempt = useRef<Attempt | null>(null);
  const promptOpener = useRef<HTMLElement | null>(null);
  const started = useRef(false);

  // A toast waits while the pointer is over it or focus is inside it (so Undo can be reached),
  // then gets its full time again once both have left.
  const [toastHeld, setToastHeld] = useState({ hover: false, focus: false });
  const toast = useCallback((text: string, action?: ToastAction) => {
    setToast({ text, id: Date.now(), action: action ?? null });
    setToastHeld({ hover: false, focus: false });
  }, []);
  const held = toastHeld.hover || toastHeld.focus;
  useEffect(() => {
    if (!toastState || held) return;
    const timer = setTimeout(() => setToast(null), toastState.action ? 6000 : 4000);
    return () => clearTimeout(timer);
  }, [toastState, held]);

  const finish = useCallback(
    (outcome: HandoffOutcome, attempt: Attempt) => {
      if ("viewer" in outcome) {
        pendingAttempt.current = null;
        setViewer(outcome.viewer);
        setGeneration((n) => n + 1);
        setNotice(null);
        const name = outcome.viewer.displayName;
        if (attempt.kind === "launch") {
          // The banner says who, instead of the toast; screen readers hear it once, and focus stays.
          changeBanner({ name, acted: false });
          announce(fillName(labels.launchAnnounce, name));
        } else {
          changeBanner(null);
          toast(fill(labels.signedIn, { name }));
        }
      } else {
        // Unavailable means unchecked: the same token can be tried again while it's still valid.
        pendingAttempt.current = outcome.notice === "unavailable" ? attempt : null;
        setNotice(outcome.notice);
      }
    },
    [labels, toast, announce, changeBanner],
  );
  const exchange = useCallback(
    (attempt: Attempt) => {
      void complete(attempt).then((outcome) => {
        finish(outcome, attempt);
      });
    },
    [finish],
  );

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (launch) exchange({ kind: "launch", token: launch });
    else if (handoff) exchange({ kind: "handoff", handoff });
    else if (!knownViewer) {
      fetchViewer()
        .then((found) => {
          setViewer(found);
        })
        .catch(() => {
          setViewer(null);
        });
    }
  }, [exchange, handoff, launch, knownViewer]);

  // A token can also arrive without a page load (a same-page redirect from the host).
  useEffect(() => {
    const onHashChange = () => {
      const token = takeLaunch();
      const returned = token ? null : takeHandoff();
      if (!token && !returned) return;
      setNotice("progress");
      exchange(token ? { kind: "launch", token } : { kind: "handoff", handoff: returned! });
    };
    addEventListener("hashchange", onHashChange);
    return () => removeEventListener("hashchange", onHashChange);
  }, [exchange]);

  const startSignIn = useCallback(
    (intent?: Intent) => {
      if (!config.signIn) return;
      const state = randomState();
      // Without storage the returning token can't be matched to this tab, so it won't be used.
      savePending({ state, startedAt: Date.now(), intent: intent ?? null, auto: false });
      location.assign(signInUrl(config.signIn, state));
    },
    [config.signIn],
  );

  const auth = useMemo<Auth>(
    () => ({
      viewer,
      generation,
      available: config.signIn !== null,
      appName,
      notice,
      dismissNotice: () => setNotice(null),
      retrySignIn: () => {
        if (!pendingAttempt.current) return startSignIn();
        setNotice("progress");
        exchange(pendingAttempt.current);
      },
      startSignIn,
      promptSignIn: (reason, intent) => {
        promptOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setPrompt(intent ? { reason, intent } : { reason });
      },
      signOut: async (options) => {
        await requestSignOut().catch(() => undefined);
        // Signing out sticks: automatic sign-in doesn't sign them back in this browser session.
        if (config.signIn?.auto) markAutoSignInTried(config.basePath);
        focusSignIn.current = options?.focusSignIn === true;
        changeBanner(null);
        // Nothing earlier, such as who a launch link signed in, stays in the live region.
        announce("");
        setViewer(null);
        setGeneration((n) => n + 1);
        toast(labels.signedOut);
      },
      takeFocusSignIn: () => {
        const take = focusSignIn.current;
        focusSignIn.current = false;
        return take;
      },
      launchBanner: banner && viewer?.displayName === banner.name ? banner : null,
      dismissLaunchBanner: () => changeBanner(null),
      notePostOrVote: () => {
        if (banner && !banner.acted) changeBanner({ ...banner, acted: true });
      },
      notePageView: () => {
        if (banner?.acted) changeBanner(null);
      },
      sessionEnded: () => {
        changeBanner(null);
        setViewer(null);
        setGeneration((n) => n + 1);
        setNotice("again");
      },
      adminRefused: () => {
        setViewer((current) => (current ? { ...current, admin: false } : current));
        setGeneration((n) => n + 1);
        setNotice("refused");
      },
      toast,
      announce,
    }),
    [
      viewer,
      generation,
      config.signIn,
      config.basePath,
      appName,
      notice,
      exchange,
      startSignIn,
      labels,
      toast,
      announce,
      banner,
      changeBanner,
    ],
  );

  return (
    <AuthContext.Provider value={auth}>
      {children}
      <SignInSheet
        open={prompt !== null && viewer === null}
        reason={prompt?.reason ?? "vote"}
        onClose={() => setPrompt(null)}
        onSignIn={() => startSignIn(prompt?.intent)}
        returnFocus={() => promptOpener.current}
      />
      <output data-ca="toast">
        {toastState ? (
          <div
            key={toastState.id}
            onMouseEnter={() => setToastHeld((h) => ({ ...h, hover: true }))}
            onMouseLeave={() => setToastHeld((h) => ({ ...h, hover: false }))}
            onFocus={() => setToastHeld((h) => ({ ...h, focus: true }))}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setToastHeld((h) => ({ ...h, focus: false }));
            }}
          >
            {toastState.text}
            {toastState.action ? (
              <button
                type="button"
                className="ca-toast-action"
                onClick={() => {
                  toastState.action?.run();
                  setToast(null);
                }}
              >
                {toastState.action.label}
              </button>
            ) : null}
          </div>
        ) : null}
      </output>
    </AuthContext.Provider>
  );
}
