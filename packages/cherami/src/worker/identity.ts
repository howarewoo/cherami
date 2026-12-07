import type { Board } from "./board";
import { findSession, readSessionToken, renewSession, sessionCookie } from "./session";

/**
 * The one place for request identity and permission checks. A visitor is anonymous unless their
 * session cookie names a live session from the sign-in handoff. Routes never inspect cookies,
 * tokens or roles themselves: they ask `can`, and admin actions (#3) do the same.
 */
export type Viewer =
  | { kind: "anonymous" }
  | {
      kind: "user";
      userId: number;
      hostUserId: string;
      displayName: string;
      admin: boolean;
      /** The session's stored hash, for sign-out. */
      sessionHash: string;
    };

export type Action = "read" | "post" | "vote" | "admin";

export interface Identity {
  viewer: Viewer;
  /** A Set-Cookie value when the session was renewed on this request. */
  renewedCookie: string | null;
}

const ANONYMOUS: Identity = { viewer: { kind: "anonymous" }, renewedCookie: null };

export async function getViewer(request: Request, board: Board, now = Date.now()): Promise<Identity> {
  const token = readSessionToken(request);
  if (!token) return ANONYMOUS;
  const session = await findSession(board.db, token, now);
  if (!session) return ANONYMOUS;
  const renewedUntil = await renewSession(board.db, session, now);
  return {
    viewer: {
      kind: "user",
      userId: session.userId,
      hostUserId: session.hostUserId,
      displayName: session.displayName,
      admin: board.config.host?.adminUserIds.includes(session.hostUserId) ?? false,
      sessionHash: session.idHash,
    },
    renewedCookie: renewedUntil ? sessionCookie(token, renewedUntil, now) : null,
  };
}

export function can(viewer: Viewer, action: Action): boolean {
  switch (action) {
    case "read":
      return true;
    case "post":
    case "vote":
      return viewer.kind === "user";
    case "admin":
      return viewer.kind === "user" && viewer.admin;
  }
}

/** What the browser may know about the viewer. */
export const publicViewer = (viewer: Viewer) =>
  viewer.kind === "user" ? { displayName: viewer.displayName, admin: viewer.admin } : null;
