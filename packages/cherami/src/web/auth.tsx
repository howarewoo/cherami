import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError, exchangeToken, fetchViewer, signOut as requestSignOut, vote, type Viewer } from "./api";
import { SignInSheet } from "./components/SignInSheet";
import { useConfig } from "./config-context";
import { fill } from "./format";

/** What a visitor was doing when they were sent to sign in; finished when they come back. */
type Intent = { vote: number };
const INTENT_KEY = "cherami:intent";

export type Notice = "progress" | "again" | "unavailable" | null;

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
  toast: (text: string) => void;
  /** Reads a message to screen readers (the page's polite live region). */
  announce: (text: string) => void;
}

const AuthContext = createContext<Auth | null>(null);

export function useAuth(): Auth {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error("useAuth needs an AuthProvider");
  return auth;
}

/**
 * Reads and removes the handoff token (`#token=…`) so it never stays in the address bar or
 * history. Called once at start-up, before the first render.
 */
export function takeHandoffToken(): string | null {
  const params = new URLSearchParams(location.hash.slice(1));
  const token = params.get("token");
  if (!token) return null;
  history.replaceState(history.state, "", `${location.pathname}${location.search}`);
  return token;
}

function readIntent(): Intent | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(INTENT_KEY) ?? "null") as unknown;
    sessionStorage.removeItem(INTENT_KEY);
    const id = (value as Partial<Intent> | null)?.vote;
    return typeof id === "number" && Number.isSafeInteger(id) ? { vote: id } : null;
  } catch {
    return null;
  }
}

type HandoffOutcome = { viewer: Viewer } | { notice: "again" | "unavailable" };

/** Exchanges a handoff token for a session, then finishes what the visitor was doing (a vote). */
async function completeHandoff(token: string): Promise<HandoffOutcome> {
  try {
    const viewer = await exchangeToken(token);
    const intent = readIntent();
    if (intent) await vote(intent.vote, true).catch(() => undefined);
    return { viewer };
  } catch (error) {
    // 503 (the host's keys couldn't be fetched) or a network failure: the token is still unused.
    if (!(error instanceof ApiError) || error.status === 503) return { notice: "unavailable" };
    readIntent(); // a rejected token drops the pending vote
    return { notice: "again" };
  }
}

export function AuthProvider(props: {
  children: ReactNode;
  announce: (text: string) => void;
  /** A handoff token from the URL, to exchange for a session. */
  handoffToken: string | null;
}) {
  const { children, announce, handoffToken } = props;
  const config = useConfig();
  const { labels } = config;
  const appName = config.signIn?.appName ?? config.name;
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const [generation, setGeneration] = useState(0);
  const [notice, setNotice] = useState<Notice>(handoffToken ? "progress" : null);
  const [prompt, setPrompt] = useState<{ reason: "vote" | "post"; intent?: Intent } | null>(null);
  const [toastState, setToast] = useState<{ text: string; id: number } | null>(null);
  const pendingToken = useRef<string | null>(null);
  const promptOpener = useRef<HTMLElement | null>(null);
  const started = useRef(false);

  const toast = useCallback((text: string) => setToast({ text, id: Date.now() }), []);
  useEffect(() => {
    if (!toastState) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toastState]);

  const finishHandoff = useCallback(
    (outcome: HandoffOutcome, token: string) => {
      if ("viewer" in outcome) {
        pendingToken.current = null;
        setViewer(outcome.viewer);
        setGeneration((n) => n + 1);
        setNotice(null);
        toast(fill(labels.signedIn, { name: outcome.viewer.displayName }));
      } else {
        pendingToken.current = outcome.notice === "unavailable" ? token : null;
        setNotice(outcome.notice);
      }
    },
    [labels, toast],
  );
  const exchange = useCallback(
    (token: string) => {
      void completeHandoff(token).then((outcome) => {
        finishHandoff(outcome, token);
      });
    },
    [finishHandoff],
  );

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (handoffToken) exchange(handoffToken);
    else {
      fetchViewer()
        .then((found) => {
          setViewer(found);
        })
        .catch(() => {
          setViewer(null);
        });
    }
  }, [exchange, handoffToken]);

  // A token can also arrive without a page load (a same-page redirect from the host).
  useEffect(() => {
    const onHashChange = () => {
      const token = takeHandoffToken();
      if (!token) return;
      setNotice("progress");
      exchange(token);
    };
    addEventListener("hashchange", onHashChange);
    return () => removeEventListener("hashchange", onHashChange);
  }, [exchange]);

  const startSignIn = useCallback(
    (intent?: Intent) => {
      if (!config.signIn) return;
      try {
        if (intent) sessionStorage.setItem(INTENT_KEY, JSON.stringify(intent));
        else sessionStorage.removeItem(INTENT_KEY);
      } catch {
        // Storage unavailable: sign-in still works, the vote just isn't replayed.
      }
      const returnTo = `${location.origin}${location.pathname}${location.search}`;
      location.assign(config.signIn.url.replace("{returnTo}", encodeURIComponent(returnTo)));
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
        if (!pendingToken.current) return startSignIn();
        setNotice("progress");
        exchange(pendingToken.current);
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
      <output data-ca="toast">{toastState ? <div key={toastState.id}>{toastState.text}</div> : null}</output>
    </AuthContext.Provider>
  );
}
