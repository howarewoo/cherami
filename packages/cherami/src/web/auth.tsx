import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError, exchangeToken, fetchViewer, signOut as requestSignOut, vote, type Viewer } from "./api";
import { SignInSheet } from "./components/SignInSheet";
import { useConfig } from "./config-context";
import { fill } from "./format";

/** What a visitor was doing when they were sent to sign in; finished when they come back. */
type Intent = { vote: number };

/**
 * A sign-in this tab started: a one-time random state, sent to the host inside the return URL,
 * and what the visitor was doing. A token that comes back is exchanged only if it carries this
 * tab's state (login CSRF protection), and the host signs the same state into the token.
 */
interface PendingSignIn {
  state: string;
  startedAt: number;
  intent: Intent | null;
}
const PENDING_KEY = "cherami:sign-in";
/** The return URL's query parameter that carries the state through the host. */
export const STATE_PARAM = "cherami_state";
const PENDING_TTL = 10 * 60_000;

/** A token returned for a sign-in this tab started. */
export interface Handoff {
  token: string;
  state: string;
  intent: Intent | null;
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
  signOut: () => Promise<void>;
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

function randomState() {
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
    return { state: value.state, startedAt: value.startedAt, intent };
  } catch {
    return null;
  }
}

/**
 * Reads the handoff token (`#token=…`) and the state (`?cherami_state=…`) and removes both from
 * the address bar, so the token never stays in history. Returns the token only when this tab
 * started that sign-in in the last 10 minutes; any other token is dropped without being
 * exchanged. Called at start-up, before the first render, and when the fragment changes.
 */
export function takeHandoff(now = Date.now()): Handoff | null {
  const url = new URL(location.href);
  const token = new URLSearchParams(url.hash.slice(1)).get("token");
  const state = url.searchParams.get(STATE_PARAM);
  if (!token && state === null) return null;
  url.searchParams.delete(STATE_PARAM);
  history.replaceState(history.state, "", `${url.pathname}${url.search}${token ? "" : url.hash}`);
  if (!token) return null;
  const pending = takePending();
  const fresh = pending !== null && now >= pending.startedAt && now - pending.startedAt <= PENDING_TTL;
  if (!fresh || !state || pending.state !== state) return null;
  return { token, state, intent: pending.intent };
}

type HandoffOutcome = { viewer: Viewer } | { notice: "again" | "unavailable" };

/** Exchanges a handoff token for a session, then finishes what the visitor was doing (a vote). */
async function completeHandoff(handoff: Handoff): Promise<HandoffOutcome> {
  try {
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
}) {
  const { children, announce, handoff } = props;
  const config = useConfig();
  const { labels } = config;
  const appName = config.signIn?.appName ?? config.name;
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const [generation, setGeneration] = useState(0);
  const [notice, setNotice] = useState<Notice>(handoff ? "progress" : null);
  const [prompt, setPrompt] = useState<{ reason: "vote" | "post"; intent?: Intent } | null>(null);
  const [toastState, setToast] = useState<{ text: string; id: number; action: ToastAction | null } | null>(null);
  const pendingHandoff = useRef<Handoff | null>(null);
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

  const finishHandoff = useCallback(
    (outcome: HandoffOutcome, attempt: Handoff) => {
      if ("viewer" in outcome) {
        pendingHandoff.current = null;
        setViewer(outcome.viewer);
        setGeneration((n) => n + 1);
        setNotice(null);
        toast(fill(labels.signedIn, { name: outcome.viewer.displayName }));
      } else {
        // Unavailable means unchecked: the same token can be tried again while it's still valid.
        pendingHandoff.current = outcome.notice === "unavailable" ? attempt : null;
        setNotice(outcome.notice);
      }
    },
    [labels, toast],
  );
  const exchange = useCallback(
    (attempt: Handoff) => {
      void completeHandoff(attempt).then((outcome) => {
        finishHandoff(outcome, attempt);
      });
    },
    [finishHandoff],
  );

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (handoff) exchange(handoff);
    else {
      fetchViewer()
        .then((found) => {
          setViewer(found);
        })
        .catch(() => {
          setViewer(null);
        });
    }
  }, [exchange, handoff]);

  // A token can also arrive without a page load (a same-page redirect from the host).
  useEffect(() => {
    const onHashChange = () => {
      const returned = takeHandoff();
      if (!returned) return;
      setNotice("progress");
      exchange(returned);
    };
    addEventListener("hashchange", onHashChange);
    return () => removeEventListener("hashchange", onHashChange);
  }, [exchange]);

  const startSignIn = useCallback(
    (intent?: Intent) => {
      if (!config.signIn) return;
      const state = randomState();
      const pending: PendingSignIn = { state, startedAt: Date.now(), intent: intent ?? null };
      try {
        sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
      } catch {
        // Without storage the returning token can't be matched to this tab, so it won't be used.
      }
      // Always come back to the board's own origin, carrying this sign-in's state.
      const returnTo = new URL(`${location.pathname}${location.search}`, config.signIn.origin);
      returnTo.searchParams.set(STATE_PARAM, state);
      location.assign(config.signIn.url.replace("{returnTo}", encodeURIComponent(returnTo.href)));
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
        if (!pendingHandoff.current) return startSignIn();
        setNotice("progress");
        exchange(pendingHandoff.current);
      },
      startSignIn,
      promptSignIn: (reason, intent) => {
        promptOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setPrompt(intent ? { reason, intent } : { reason });
      },
      signOut: async () => {
        await requestSignOut().catch(() => undefined);
        setViewer(null);
        setGeneration((n) => n + 1);
        toast(labels.signedOut);
      },
      sessionEnded: () => {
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
    [viewer, generation, config.signIn, appName, notice, exchange, startSignIn, labels, toast, announce],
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
