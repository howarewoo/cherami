// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import type { CommentsSetting } from "../config/types";
import type { Board } from "./board";
import type { CommentPostState } from "./database";
import { readSessionToken, resumeSession, sessionCookie } from "./session";

/**
 * The one place for request identity and permission checks. A visitor is anonymous unless their
 * session cookie names a live session, which the board starts only for a user its auth adapter
 * verified. Whether they are an admin is the auth adapter's answer. Routes never inspect
 * cookies, tokens or roles themselves: they ask `can`, and admin actions (#3) do the same.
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

/** What `can(viewer, "comment", …)` needs: the board's setting and the post's author and state. */
export interface CommentTarget {
  setting: CommentsSetting | undefined;
  post: CommentPostState;
}

export interface Identity {
  viewer: Viewer;
  /** A Set-Cookie value when the session was renewed on this request. */
  renewedCookie: string | null;
}

const ANONYMOUS: Identity = { viewer: { kind: "anonymous" }, renewedCookie: null };

export async function getViewer(request: Request, board: Board, now = Date.now()): Promise<Identity> {
  const { basePath } = board.config;
  const token = readSessionToken(request, basePath);
  // Without an auth adapter nobody can sign in, so no session counts.
  if (!token || !board.auth) return ANONYMOUS;
  const session = await resumeSession(board.db, token, now);
  if (!session) return ANONYMOUS;
  const user = { hostUserId: session.hostUserId, displayName: session.displayName };
  return {
    viewer: {
      kind: "user",
      userId: session.userId,
      ...user,
      admin: board.auth.isAdmin(user),
      sessionHash: session.idHash,
    },
    renewedCookie: session.renewedUntil ? sessionCookie(token, session.renewedUntil, now, basePath) : null,
  };
}

/**
 * Whether the viewer may do something. `comment` (add a comment to a post) also needs the board's
 * setting and the post: nobody comments when comments are off or on a hidden or locked post;
 * otherwise `"signed-in"` lets anyone signed in, `"authors"` the post's author and admins, and
 * `"admins"` admins only. `delete_comment` needs the comment's author: only they may delete it.
 */
export function can(viewer: Viewer, action: Action): boolean;
export function can(viewer: Viewer, action: "comment", target: CommentTarget): boolean;
export function can(viewer: Viewer, action: "delete_comment", comment: { authorId: number }): boolean;
export function can(viewer: Viewer, action: Action | "comment" | "delete_comment", target?: unknown): boolean {
  switch (action) {
    case "comment": {
      const { setting, post } = target as CommentTarget;
      if (!setting || viewer.kind !== "user" || post.hidden || post.locked) return false;
      if (setting === "signed-in") return true;
      if (setting === "authors") return viewer.admin || viewer.userId === post.authorId;
      return viewer.admin;
    }
    case "delete_comment":
      return viewer.kind === "user" && viewer.userId === (target as { authorId: number }).authorId;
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
