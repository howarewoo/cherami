import { beforeEach, describe, expect, it } from "vitest";
import { InvalidCursor, type Database } from "../../src/worker/database";

/**
 * The database adapter contract: every adapter must pass it. An adapter's test file calls
 * `databaseContract` with a factory that returns a fresh, empty database, plus `hidePost`
 * (moderation arrives with #3, so tests reach past the interface for it).
 */
export interface ContractSubject {
  db: Database;
  hidePost: (id: number) => Promise<void>;
}

const T0 = Date.UTC(2026, 10, 1);
const MINUTE = 60_000;

export function databaseContract(name: string, setup: () => Promise<ContractSubject>) {
  describe(`database adapter contract: ${name}`, () => {
    let db: Database;
    let hidePost: ContractSubject["hidePost"];
    beforeEach(async () => {
      ({ db, hidePost } = await setup());
    });

    const user = (id: string, displayName = id) => db.upsertUser({ hostUserId: id, displayName }, T0);
    const post = (authorId: number, title: string, at: number, details = "") =>
      db.createPost(authorId, { title, details }, at);
    const list = (query: Partial<Parameters<Database["listPosts"]>[0]> = {}) =>
      db.listPosts({ sort: "top", status: null, cursor: null, limit: 50, viewerId: null, ...query });

    describe("users", () => {
      it("keeps one user per host user ID and refreshes the display name", async () => {
        const first = await user("h1", "Maya");
        const again = await db.upsertUser({ hostUserId: "h1", displayName: "Maya Rossi" }, T0 + 1);
        expect(again).toBe(first);
        expect((await post(first, "Idea", T0)).author.displayName).toBe("Maya Rossi");
        expect(await user("h2")).not.toBe(first);
      });
    });

    describe("posts", () => {
      it("creates a live post with its author's vote", async () => {
        const author = await user("h1", "Maya");
        const created = await post(author, "Weekly summary", T0, "First.\n\nSecond.");
        expect(created).toMatchObject({
          title: "Weekly summary",
          details: "First.\n\nSecond.",
          status: "open",
          voteCount: 1,
          voted: true,
          author: { displayName: "Maya" },
          createdAt: new Date(T0).toISOString(),
        });
        expect(await db.getPost(created.id, null)).not.toHaveProperty("voted");
        expect((await db.getPost(created.id, await user("h2")))?.voted).toBe(false);
        expect((await list()).posts[0]).toMatchObject({ id: created.id, excerpt: "First." });
      });

      it("writes a post and its author's vote together, or neither", async () => {
        const author = await user("h1");
        const created = await post(author, "Idea", T0);
        expect((await db.setVote(created.id, author, true, T0))?.voteCount).toBe(1);
        // An author that doesn't exist: nothing is left behind, so a retry can't duplicate a post.
        await expect(post(9999, "Orphan", T0)).rejects.toBeInstanceOf(Error);
        const page = await list();
        expect(page.posts.map((p) => p.title)).toEqual(["Idea"]);
        expect(page.counts.all).toBe(1);
      });

      it("sorts by votes for Top and by time for New, filters by status, and counts", async () => {
        const [a, b] = [await user("a"), await user("b")];
        const older = await post(a, "Older, popular", T0);
        const newer = await post(a, "Newer", T0 + MINUTE);
        await db.setVote(older.id, b, true, T0);
        expect((await list({ sort: "top" })).posts.map((p) => p.id)).toEqual([older.id, newer.id]);
        expect((await list({ sort: "new" })).posts.map((p) => p.id)).toEqual([newer.id, older.id]);
        expect((await list({ status: "planned" })).posts).toEqual([]);
        const page = await list({ status: "open" });
        expect(page.posts).toHaveLength(2);
        expect(page.counts).toEqual({ all: 2, open: 2, planned: 0, in_progress: 0, done: 0, declined: 0 });
      });

      it("never shows hidden posts", async () => {
        const a = await user("a");
        const visible = await post(a, "Visible", T0);
        const hidden = await post(a, "Hidden", T0 + 1);
        await hidePost(hidden.id);
        const page = await list();
        expect(page.posts.map((p) => p.id)).toEqual([visible.id]);
        expect(page.counts.all).toBe(1);
        expect(await db.getPost(hidden.id, null)).toBeNull();
        expect(await db.getPost(9999, null)).toBeNull();
      });

      it("marks the viewer's votes", async () => {
        const [a, b] = [await user("a"), await user("b")];
        const p = await post(a, "Idea", T0);
        expect((await list({ viewerId: b })).posts[0]?.voted).toBe(false);
        expect((await list({ viewerId: a })).posts[0]?.voted).toBe(true);
        expect((await list()).posts[0]).not.toHaveProperty("voted");
        expect(p.voted).toBe(true);
      });

      it("pages with its own cursor, without repeats, and rejects a foreign cursor", async () => {
        const a = await user("a");
        for (let i = 0; i < 5; i++) await post(a, `Post ${i}`, T0 + i);
        const seen: number[] = [];
        let cursor: string | null = null;
        do {
          const page = await list({ sort: "new", limit: 2, cursor });
          seen.push(...page.posts.map((p) => p.id));
          cursor = page.nextCursor;
        } while (cursor);
        expect(seen).toHaveLength(5);
        expect(new Set(seen).size).toBe(5);
        await expect(list({ cursor: "not-a-cursor" })).rejects.toBeInstanceOf(InvalidCursor);
      });
    });

    describe("votes", () => {
      it("toggles one vote per user, idempotently", async () => {
        const [a, b] = [await user("a"), await user("b")];
        const p = await post(a, "Idea", T0);
        expect(await db.setVote(p.id, b, true, T0)).toEqual({ voted: true, voteCount: 2 });
        expect(await db.setVote(p.id, b, true, T0)).toEqual({ voted: true, voteCount: 2 });
        expect(await db.setVote(p.id, b, false, T0)).toEqual({ voted: false, voteCount: 1 });
        expect(await db.setVote(p.id, b, false, T0)).toEqual({ voted: false, voteCount: 1 });
      });

      it("refuses hidden and missing posts", async () => {
        const a = await user("a");
        const p = await post(a, "Idea", T0);
        await hidePost(p.id);
        expect(await db.setVote(p.id, a, false, T0)).toBeNull();
        expect(await db.setVote(9999, a, true, T0)).toBeNull();
      });
    });

    describe("sign-in", () => {
      it("accepts each handoff token ID once", async () => {
        expect(await db.useHandoff("jti-1", T0 + MINUTE)).toBe(true);
        expect(await db.useHandoff("jti-1", T0 + MINUTE)).toBe(false);
        expect(await db.useHandoff("jti-2", T0 + MINUTE)).toBe(true);
      });

      it("finds live sessions with their user, extends and deletes them", async () => {
        const a = await user("h1", "Maya");
        await db.createSession({ idHash: "hash-1", userId: a, expiresAt: T0 + MINUTE }, T0);
        expect(await db.findSession("hash-1", T0)).toEqual({
          userId: a,
          hostUserId: "h1",
          displayName: "Maya",
          expiresAt: T0 + MINUTE,
        });
        expect(await db.findSession("hash-1", T0 + MINUTE)).toBeNull();
        await db.extendSession("hash-1", T0 + 10 * MINUTE);
        expect((await db.findSession("hash-1", T0 + MINUTE))?.expiresAt).toBe(T0 + 10 * MINUTE);
        await db.deleteSession("hash-1");
        expect(await db.findSession("hash-1", T0)).toBeNull();
        expect(await db.findSession("unknown", T0)).toBeNull();
      });
    });

    describe("rate limits", () => {
      it("counts per key and window", async () => {
        expect(await db.countRequest("post:u1", T0, T0 + MINUTE)).toBe(1);
        expect(await db.countRequest("post:u1", T0, T0 + MINUTE)).toBe(2);
        expect(await db.countRequest("post:u2", T0, T0 + MINUTE)).toBe(1);
        expect(await db.countRequest("post:u1", T0 + MINUTE, T0 + 2 * MINUTE)).toBe(1);
      });
    });

    describe("housekeeping", () => {
      it("prunes only what has expired", async () => {
        const a = await user("a");
        await db.createSession({ idHash: "old", userId: a, expiresAt: T0 }, T0 - MINUTE);
        await db.createSession({ idHash: "live", userId: a, expiresAt: T0 + MINUTE }, T0);
        await db.useHandoff("old-jti", T0);
        await db.useHandoff("live-jti", T0 + MINUTE);
        await db.countRequest("old", T0 - MINUTE, T0);
        await db.countRequest("live", T0, T0 + MINUTE);
        await db.pruneExpired(T0 + 1);
        expect(await db.findSession("live", T0)).not.toBeNull();
        expect(await db.useHandoff("live-jti", T0 + MINUTE)).toBe(false);
        expect(await db.useHandoff("old-jti", T0)).toBe(true);
        expect(await db.countRequest("old", T0 - MINUTE, T0)).toBe(1);
        expect(await db.countRequest("live", T0, T0 + MINUTE)).toBe(2);
      });
    });
  });
}
