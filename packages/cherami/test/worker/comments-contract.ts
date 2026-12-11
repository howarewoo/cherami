// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CheramiConfig, CommentsSetting } from "../../src/config/types";
import type { AuthAdapter } from "../../src/worker/auth";
import type { Database } from "../../src/worker/database";
import { createHandler } from "../../src/worker/handler";
import type { CommentPage, PostComment, PostDetail, PostPage } from "../../src/worker/posts";

/**
 * Comments through the board's own routes, on one database adapter: who may comment in each mode,
 * locking, hiding, deleting and the counts. Each adapter's test file calls `commentRoutes` with a
 * factory that returns a fresh, migrated, empty database. The stand-in host signs in whoever its
 * credential names: "author" writes the post, "member" is anyone else, "admin" is an admin.
 */
const BOARD = "https://feedback.example.com";
const NAMES: Record<string, string> = { author: "Maya R.", member: "Sam O.", admin: "Rae T.", other: "Jonas P." };
let n = 0;
const auth: AuthAdapter = {
  verifyHandoff: async (credential, now) => ({
    user: { hostUserId: credential, displayName: NAMES[credential] ?? credential },
    tokenId: `t-${++n}-${Math.random()}`,
    expiresAt: now + 60_000,
    state: "s",
  }),
  isAdmin: (user) => user.hostUserId === "admin",
};
const assets = { fetch: async () => new Response("not found", { status: 404 }) };

type Viewer = "anonymous" | "member" | "author" | "admin";
const ERRORS: Record<number, string | undefined> = { 401: "sign_in_required", 403: "forbidden" };

export function commentRoutes(name: string, setup: () => Promise<{ db: Database }>) {
  describe(`comments through the routes: ${name}`, () => {
    let db: Database;
    let handler: ReturnType<typeof createHandler>;
    const cookies: Partial<Record<Viewer | "other", string>> = {};
    // Fixed in the middle of a 10-minute window, so the rate limit's windows never roll over mid-test.
    const NOW = Date.UTC(2026, 10, 1, 12, 5);

    const board = (comments: CommentsSetting | undefined, more: Partial<CheramiConfig> = {}) =>
      createHandler(
        { url: BOARD, name: "Example", ...(comments === undefined ? {} : { comments }), ...more },
        { database: db, auth, assets },
      );

    function call(method: string, path: string, options: { body?: unknown; as?: Viewer | "other" } = {}) {
      const headers = new Headers({ origin: BOARD });
      if (options.body !== undefined) headers.set("content-type", "application/json");
      const cookie = options.as && options.as !== "anonymous" ? cookies[options.as] : undefined;
      if (cookie) headers.set("cookie", cookie);
      const body = options.body === undefined ? null : JSON.stringify(options.body);
      return handler(new Request(`${BOARD}${path}`, { method, headers, body }));
    }
    const json = async <T>(response: Response | Promise<Response>, status = 200) => {
      const answered = await response;
      expect(answered.status).toBe(status);
      return (await answered.json()) as T;
    };
    const listComments = (postId: number, as: Viewer = "anonymous", cursor?: string) =>
      json<CommentPage>(call("GET", `/api/posts/${postId}/comments${cursor ? `?cursor=${cursor}` : ""}`, { as }));
    const comment = (postId: number, as: Viewer | "other", body = "A comment") =>
      call("POST", `/api/posts/${postId}/comments`, { as, body: { body } });
    const added = async (postId: number, as: Viewer | "other", body = "A comment") =>
      (await json<{ comment: PostComment }>(comment(postId, as, body), 201)).comment;
    const getPost = (id: number, as: Viewer = "anonymous") =>
      json<{ post: PostDetail }>(call("GET", `/api/posts/${id}`, { as })).then((r) => r.post);
    const rows = (as: Viewer = "anonymous") =>
      json<PostPage>(call("GET", "/api/posts?sort=new", { as })).then((page) => page.posts);

    /** A fresh board with `comments`, signed-in viewers, and a post by "author". */
    async function start(comments: CommentsSetting | undefined, more: Partial<CheramiConfig> = {}) {
      handler = board(comments, more);
      for (const who of ["author", "member", "admin", "other"] as const) {
        const response = await call("POST", "/api/session", { body: { token: who, state: "s" } });
        expect(response.status).toBe(200);
        cookies[who] = (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
      }
      const created = await json<{ post: PostDetail }>(
        call("POST", "/api/posts", { as: "author", body: { title: "Export history as CSV", details: "Please." } }),
        201,
      );
      return created.post.id;
    }

    beforeEach(async () => {
      ({ db } = await setup());
      vi.spyOn(Date, "now").mockImplementation(() => NOW);
    });
    afterEach(() => vi.restoreAllMocks());

    describe("with comments unset", () => {
      it("answers 404 on every comment route and shows no counts, lock or canComment", async () => {
        const id = await start(undefined);
        // A comment left from when comments were on stays stored, but nothing shows it.
        const viewerId = await db.upsertUser({ hostUserId: "member", displayName: "Sam O." }, NOW);
        await db.comments!.add(id, viewerId, "From before", NOW);
        await db.moderatePost(id, viewerId, { commentsLocked: true }, NOW);
        for (const as of ["anonymous", "member", "admin"] as const) {
          expect((await call("GET", `/api/posts/${id}/comments`, { as })).status).toBe(404);
          expect((await comment(id, as)).status).toBe(404);
          expect((await call("DELETE", "/api/comments/1", { as })).status).toBe(404);
          expect((await call("PATCH", "/api/comments/1", { as, body: { hidden: true } })).status).toBe(404);
          const post = await getPost(id, as === "anonymous" ? "anonymous" : as);
          expect(post).not.toHaveProperty("canComment");
          expect(post).not.toHaveProperty("commentCount");
          expect(post).not.toHaveProperty("commentsLocked");
          expect((await rows(as))[0]).not.toHaveProperty("commentCount");
        }
        const lock = await json<{ fields: unknown[] }>(
          call("PATCH", `/api/posts/${id}`, { as: "admin", body: { commentsLocked: true } }),
          400,
        );
        expect(lock.fields).toEqual([{ field: "commentsLocked", error: "invalid" }]);
      });

      it("refuses a comments setting that isn't one of the modes", () => {
        expect(() => board("everyone" as CommentsSetting)).toThrow(
          /`comments` must be false, "signed-in", "authors" or "admins"/,
        );
        expect(() => board(false)).not.toThrow();
      });
    });

    describe("who can comment", () => {
      const modes: [CommentsSetting, Record<Viewer, number>][] = [
        ["signed-in", { anonymous: 401, member: 201, author: 201, admin: 201 }],
        ["authors", { anonymous: 401, member: 403, author: 201, admin: 201 }],
        ["admins", { anonymous: 401, member: 403, author: 403, admin: 201 }],
      ];
      for (const [mode, expected] of modes) {
        it(`"${mode}": only the allowed viewers can comment, and everyone reads the comments`, async () => {
          const id = await start(mode);
          for (const [as, status] of Object.entries(expected) as [Viewer, number][]) {
            expect((await getPost(id, as)).canComment).toBe(status === 201);
            const response = await comment(id, as, `From ${as}`);
            const answer = (await response.json()) as { error?: string };
            expect([response.status, answer.error]).toEqual([status, ERRORS[status]]);
          }
          const allowed = Object.entries(expected).filter(([, status]) => status === 201);
          for (const as of ["anonymous", "member", "author", "admin"] as const) {
            const page = await listComments(id, as);
            expect(page.comments.map((c) => c.body)).toEqual(allowed.map(([who]) => `From ${who}`));
            expect(page.count).toBe(allowed.length);
          }
        });
      }

      it("marks the viewer's own comments and admins' comments", async () => {
        const id = await start("signed-in");
        await added(id, "member", "Mine");
        await added(id, "admin", "Official");
        const asMember = await listComments(id, "member");
        expect(asMember.comments.map((c) => [c.body, c.author, c.mine])).toEqual([
          ["Mine", { displayName: "Sam O." }, true],
          ["Official", { displayName: "Rae T.", admin: true }, undefined],
        ]);
        expect((await listComments(id)).comments.some((c) => c.mine)).toBe(false);
      });

      it("refuses an empty or too long comment, and keeps line breaks", async () => {
        const id = await start("signed-in");
        expect(await json(comment(id, "member", "  \n "), 400)).toEqual({
          error: "invalid",
          fields: [{ field: "body", error: "required" }],
        });
        expect(await json(comment(id, "member", "é".repeat(2001)), 400)).toEqual({
          error: "invalid",
          fields: [{ field: "body", error: "too_long", max: 2000 }],
        });
        expect((await added(id, "member", "é".repeat(2000))).body).toHaveLength(2000);
        expect((await added(id, "member", " First\r\nline\r\n\r\nSecond\u0000 ")).body).toBe("First\nline\n\nSecond");
      });

      it("refuses another site's page and a body that isn't JSON", async () => {
        const id = await start("signed-in");
        const foreign = await handler(
          new Request(`${BOARD}/api/posts/${id}/comments`, {
            method: "POST",
            headers: { origin: "https://evil.example", "content-type": "application/json", cookie: cookies.member! },
            body: JSON.stringify({ body: "Hi" }),
          }),
        );
        expect(foreign.status).toBe(403);
        const form = await handler(
          new Request(`${BOARD}/api/posts/${id}/comments`, {
            method: "POST",
            headers: { origin: BOARD, "content-type": "text/plain", cookie: cookies.member! },
            body: "Hi",
          }),
        );
        expect(form.status).toBe(415);
        expect((await listComments(id)).count).toBe(0);
      });

      it("limits comments per person: 10 in 10 minutes", async () => {
        const id = await start("signed-in");
        for (let i = 0; i < 10; i++) await added(id, "member", `Comment ${i}`);
        const refused = await comment(id, "member", "One too many");
        expect(refused.status).toBe(429);
        expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
        expect(await refused.json()).toMatchObject({ error: "rate_limited" });
        // Someone else still can.
        await added(id, "author", "Still fine");
        expect((await listComments(id)).count).toBe(11);
      });

      it("answers 404 for a missing post, and hides a hidden post's comments from all but admins", async () => {
        const id = await start("signed-in");
        await added(id, "member", "Before hiding");
        expect((await comment(9999, "member")).status).toBe(404);
        expect((await call("GET", "/api/posts/9999/comments")).status).toBe(404);
        await json(call("PATCH", `/api/posts/${id}`, { as: "admin", body: { hidden: true } }));
        for (const as of ["anonymous", "member", "author"] as const) {
          expect((await call("GET", `/api/posts/${id}/comments`, { as })).status).toBe(404);
        }
        expect((await comment(id, "member")).status).toBe(404);
        expect((await listComments(id, "admin")).comments.map((c) => c.body)).toEqual(["Before hiding"]);
        expect((await getPost(id, "admin")).canComment).toBe(false);
        expect((await comment(id, "admin")).status).toBe(403);
      });
    });

    describe("locking", () => {
      it("stops everyone adding comments, keeps existing ones, records it and unlocks", async () => {
        const id = await start("signed-in");
        await added(id, "member", "Before the lock");
        for (const as of ["member", "author"] as const) {
          expect((await call("PATCH", `/api/posts/${id}`, { as, body: { commentsLocked: true } })).status).toBe(403);
        }
        const locked = await json<{ post: PostDetail }>(
          call("PATCH", `/api/posts/${id}`, { as: "admin", body: { commentsLocked: true } }),
        );
        expect(locked.post).toMatchObject({ commentsLocked: true, canComment: false });
        expect(locked.post.history?.[0]).toMatchObject({ kind: "comments_locked", by: { displayName: "Rae T." } });
        for (const as of ["member", "author", "admin"] as const) {
          expect((await getPost(id, as)).canComment).toBe(false);
          const refused = await comment(id, as, "After the lock");
          expect(refused.status).toBe(403);
          expect(await refused.json()).toEqual({ error: "comments_locked" });
        }
        expect((await getPost(id)).commentsLocked).toBe(true);
        expect((await listComments(id, "member")).comments.map((c) => c.body)).toEqual(["Before the lock"]);
        // The record stays admin-only.
        expect(await getPost(id, "member")).not.toHaveProperty("history");
        const unlocked = await json<{ post: PostDetail }>(
          call("PATCH", `/api/posts/${id}`, { as: "admin", body: { commentsLocked: false } }),
        );
        expect(unlocked.post).not.toHaveProperty("commentsLocked");
        expect(unlocked.post.canComment).toBe(true);
        expect(unlocked.post.history?.map((e) => e.kind)).toEqual(["comments_unlocked", "comments_locked"]);
        await added(id, "member", "Open again");
      });
    });

    describe("hiding", () => {
      it("hides a comment from everyone but admins, who see it marked, with the record; unhide brings it back", async () => {
        const id = await start("signed-in");
        await added(id, "author", "Kept");
        const spam = await added(id, "other", "Spam");
        for (const as of ["anonymous", "member", "other"] as const) {
          expect((await call("PATCH", `/api/comments/${spam.id}`, { as, body: { hidden: true } })).status).toBe(
            as === "anonymous" ? 401 : 403,
          );
        }
        expect(await json(call("PATCH", `/api/comments/${spam.id}`, { as: "admin", body: {} }), 400)).toMatchObject({
          fields: [{ field: "hidden", error: "invalid" }],
        });
        expect((await call("PATCH", "/api/comments/9999", { as: "admin", body: { hidden: true } })).status).toBe(404);

        const hidden = await json<{ comment: PostComment; post: PostDetail }>(
          call("PATCH", `/api/comments/${spam.id}`, { as: "admin", body: { hidden: true } }),
        );
        expect(hidden.comment.hidden).toEqual({ by: { displayName: "Rae T." }, at: new Date(NOW).toISOString() });
        expect(hidden.post.history?.[0]).toEqual({
          kind: "comment_hidden",
          status: null,
          comment: { id: spam.id, author: { displayName: "Jonas P." } },
          by: { displayName: "Rae T." },
          at: new Date(NOW).toISOString(),
        });
        for (const as of ["anonymous", "member", "author"] as const) {
          const page = await listComments(id, as);
          expect(page.comments.map((c) => c.body)).toEqual(["Kept"]);
          expect(page.count).toBe(1);
        }
        // Its own author doesn't see it either.
        expect((await json<CommentPage>(call("GET", `/api/posts/${id}/comments`, { as: "other" }))).count).toBe(1);
        const asAdmin = await listComments(id, "admin");
        expect(asAdmin.comments.map((c) => [c.body, c.hidden?.by.displayName])).toEqual([
          ["Kept", undefined],
          ["Spam", "Rae T."],
        ]);
        expect(asAdmin.count).toBe(1);
        expect((await rows())[0]?.commentCount).toBe(1);
        expect((await getPost(id)).commentCount).toBe(1);

        const back = await json<{ comment: PostComment; post: PostDetail }>(
          call("PATCH", `/api/comments/${spam.id}`, { as: "admin", body: { hidden: false } }),
        );
        expect(back.comment).not.toHaveProperty("hidden");
        expect(back.post.history?.map((e) => e.kind)).toEqual(["comment_unhidden", "comment_hidden"]);
        expect((await listComments(id, "member")).comments.map((c) => c.body)).toEqual(["Kept", "Spam"]);
        expect((await rows())[0]?.commentCount).toBe(2);
      });
    });

    describe("deleting", () => {
      it("lets only the author delete their comment, for good", async () => {
        const id = await start("signed-in");
        const mine = await added(id, "member", "Mine");
        expect((await call("DELETE", `/api/comments/${mine.id}`)).status).toBe(401);
        for (const as of ["author", "admin", "other"] as const) {
          expect((await call("DELETE", `/api/comments/${mine.id}`, { as })).status).toBe(403);
        }
        expect((await listComments(id)).count).toBe(1);
        expect(await json(call("DELETE", `/api/comments/${mine.id}`, { as: "member" }))).toEqual({ deleted: true });
        expect((await call("DELETE", `/api/comments/${mine.id}`, { as: "member" })).status).toBe(404);
        expect((await listComments(id, "admin")).comments).toEqual([]);
        expect((await rows())[0]).not.toHaveProperty("commentCount");
      });

      it("lets the author delete one an admin hid, and answers others 404 for it", async () => {
        const id = await start("signed-in");
        const mine = await added(id, "member", "Hidden soon");
        await json(call("PATCH", `/api/comments/${mine.id}`, { as: "admin", body: { hidden: true } }));
        expect((await call("DELETE", `/api/comments/${mine.id}`, { as: "other" })).status).toBe(404);
        expect((await call("DELETE", `/api/comments/${mine.id}`, { as: "admin" })).status).toBe(403);
        expect((await call("DELETE", `/api/comments/${mine.id}`, { as: "member" })).status).toBe(200);
        const record = (await getPost(id, "admin")).history ?? [];
        expect(record.some((e) => e.kind === "comment_hidden")).toBe(false);
      });
    });

    describe("counts and pages", () => {
      it("counts visible comments in list rows, and pages 20 at a time, oldest first", async () => {
        const id = await start("signed-in");
        const bodies: string[] = [];
        for (let i = 0; i < 25; i++) {
          const as = i % 2 ? "member" : "author";
          // Over the per-person limit, so straight into the database for most of them.
          const userId = await db.upsertUser({ hostUserId: as, displayName: NAMES[as]! }, NOW);
          await db.comments!.add(id, userId, `Comment ${i}`, NOW + i);
          bodies.push(`Comment ${i}`);
        }
        expect((await rows())[0]?.commentCount).toBe(25);
        const first = await listComments(id);
        expect(first.comments).toHaveLength(20);
        expect(first.count).toBe(25);
        expect(first.nextCursor).not.toBeNull();
        const second = await listComments(id, "anonymous", first.nextCursor!);
        expect(second.nextCursor).toBeNull();
        expect([...first.comments, ...second.comments].map((c) => c.body)).toEqual(bodies);
        expect((await call("GET", `/api/posts/${id}/comments?cursor=nope`)).status).toBe(400);
      });
    });
  });
}
