// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { beforeEach, describe, expect, it } from "vitest";
import {
  IMAGE_CLAIM_RETRY,
  IMAGE_DELETE_AFTER,
  IMAGE_UNDO_WINDOW,
  IMAGE_UPLOAD_TTL,
  InvalidCursor,
  InvalidImages,
  type Database,
  type ImageRecords,
} from "../../src/worker/database";

/**
 * The database adapter contract: every adapter must pass it. An adapter's test file calls
 * `databaseContract` with a factory that returns a fresh, empty database.
 */
export interface ContractSubject {
  db: Database;
  /** Deletes a post the way a host would, straight in the database (the board itself never deletes posts). */
  deletePost(id: number): Promise<void>;
}

const T0 = Date.UTC(2026, 10, 1);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function databaseContract(name: string, setup: () => Promise<ContractSubject>) {
  describe(`database adapter contract: ${name}`, () => {
    let db: Database;
    let deletePost: ContractSubject["deletePost"];
    beforeEach(async () => {
      ({ db, deletePost } = await setup());
    });

    const user = (id: string, displayName = id) => db.upsertUser({ hostUserId: id, displayName }, T0);
    const post = (authorId: number, title: string, at: number, details = "") =>
      db.createPost(authorId, { title, details }, at);
    const list = (query: Partial<Parameters<Database["listPosts"]>[0]> = {}) =>
      db.listPosts({ sort: "top", status: null, cursor: null, limit: 50, viewerId: null, now: T0, ...query });
    const hidePost = async (id: number) => {
      await db.moderatePost(id, await user("moderator"), { hidden: true }, T0);
    };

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

      it("searches title and details for every word, ignoring case, with % and _ as plain text", async () => {
        const a = await user("a");
        const dark = await post(a, "Dark mode", T0, "Easier on the eyes at night.");
        const night = await post(a, "Night shift", T0 + 1, "A DARK theme for late work.");
        const percent = await post(a, "Show 100% width", T0 + 2, "snake_case names");
        const hidden = await post(a, "Dark hidden", T0 + 3);
        await hidePost(hidden.id);
        const ids = async (query: string | null, more: Partial<Parameters<Database["listPosts"]>[0]> = {}) =>
          (await list({ sort: "new", query, ...more })).posts.map((p) => p.id);
        expect(await ids("dark")).toEqual([night.id, dark.id]);
        expect(await ids("  NIGHT   dark ")).toEqual([night.id, dark.id]);
        expect(await ids("dark theme")).toEqual([night.id]);
        expect(await ids("dark nothing")).toEqual([]);
        expect(await ids("100%")).toEqual([percent.id]);
        expect(await ids("%")).toEqual([percent.id]);
        expect(await ids("e_c")).toEqual([percent.id]);
        expect(await ids("_")).toEqual([percent.id]);
        expect(await ids("\\")).toEqual([]);
        expect(await ids("   ")).toHaveLength(3);
        expect(await ids(null)).toHaveLength(3);
        expect(await ids("dark", { status: "planned" })).toEqual([]);
        const page = await list({ query: "dark", limit: 1 });
        expect(page.posts).toHaveLength(1);
        expect(page.counts.all).toBe(3);
        expect((await list({ query: "dark", cursor: page.nextCursor })).posts).toHaveLength(1);
      });

      it("searches for one word as long as a search can be (200 characters)", async () => {
        const a = await user("a");
        const word = "x".repeat(200);
        const long = await post(a, "Long word", T0, `See ${word.toUpperCase()} here.`);
        await post(a, "Short word", T0 + 1, "x".repeat(199));
        expect((await list({ query: word })).posts.map((p) => p.id)).toEqual([long.id]);
      });

      it("ignores case for A to Z only", async () => {
        const a = await user("a");
        const cafe = await post(a, "Café ÉTÉ", T0);
        const ids = async (query: string) => (await list({ query })).posts.map((p) => p.id);
        expect(await ids("CAFé")).toEqual([cafe.id]);
        expect(await ids("ÉTÉ")).toEqual([cafe.id]);
        expect(await ids("été")).toEqual([]);
        expect(await ids("CAFÉ")).toEqual([]);
      });

      it("limits titles and details by characters, not bytes", async () => {
        const a = await user("a");
        expect((await post(a, "😀".repeat(120), T0, "é".repeat(5000))).title).toBe("😀".repeat(120));
        await expect(post(a, "😀".repeat(121), T0)).rejects.toBeInstanceOf(Error);
        await expect(post(a, "Idea", T0, "é".repeat(5001))).rejects.toBeInstanceOf(Error);
        expect((await list()).counts.all).toBe(1);
      });
    });

    describe("trending", () => {
      // "Now" is 30 days after T0, so posts and votes at T0 are long out of the 7-day window.
      const NOW = T0 + 30 * DAY;
      const ids = async (query: Partial<Parameters<Database["listPosts"]>[0]>) =>
        (await list({ now: NOW, ...query })).posts.map((p) => p.id);
      const voters = (n: number, prefix: string) =>
        Promise.all(Array.from({ length: n }, (_, i) => user(`${prefix}${i}`)));

      it("ranks a few votes this week above many old ones, and Top the other way", async () => {
        const a = await user("a");
        const old = await post(a, "Old favourite", T0);
        for (const v of await voters(5, "old")) await db.setVote(old.id, v, true, T0 + DAY);
        const fresh = await post(a, "Fresh", T0);
        for (const v of await voters(2, "new")) await db.setVote(fresh.id, v, true, NOW - DAY);
        expect(await ids({ sort: "trending" })).toEqual([fresh.id, old.id]);
        expect(await ids({ sort: "top" })).toEqual([old.id, fresh.id]);
      });

      it("counts only votes in the 7 days up to now, and a removed vote lowers the rank", async () => {
        const [a, b, c, d] = [await user("a"), await user("b"), await user("c"), await user("d")];
        const edge = await post(a, "Voted 7 days ago", T0);
        const inside = await post(a, "Voted just inside the week", T0);
        await db.setVote(edge.id, b, true, NOW - 7 * DAY);
        await db.setVote(edge.id, c, true, NOW - 7 * DAY);
        await db.setVote(inside.id, b, true, NOW - 7 * DAY + 1);
        // Two recent votes put `edge` first only if votes exactly 7 days old counted; they don't.
        expect(await ids({ sort: "trending" })).toEqual([inside.id, edge.id]);
        const rising = await post(a, "Rising", T0);
        await db.setVote(rising.id, c, true, NOW - HOUR);
        await db.setVote(rising.id, d, true, NOW - HOUR);
        expect(await ids({ sort: "trending" })).toEqual([rising.id, inside.id, edge.id]);
        await db.setVote(rising.id, c, false, NOW);
        await db.setVote(rising.id, d, false, NOW);
        expect(await ids({ sort: "trending" })).toEqual([inside.id, edge.id, rising.id]);
        // Votes after now aren't in the window either.
        await db.setVote(rising.id, c, true, NOW + MINUTE);
        expect(await ids({ sort: "trending" })).toEqual([inside.id, edge.id, rising.id]);
      });

      it("breaks ties by total votes, then the newer post, then the higher id", async () => {
        const [a, b] = [await user("a"), await user("b")];
        const first = await post(a, "First", T0);
        const second = await post(a, "Second, same time", T0);
        const newer = await post(a, "Newer", T0 + 1);
        const popular = await post(a, "More votes in all", T0);
        await db.setVote(popular.id, b, true, T0);
        expect(await ids({ sort: "trending" })).toEqual([popular.id, newer.id, second.id, first.id]);
      });

      it("pages through every post exactly once while the clock moves on", async () => {
        const a = await user("a");
        const people = await voters(6, "v");
        const posts = [];
        for (let i = 0; i < 7; i++) posts.push(await post(a, `Post ${i}`, T0 + (i % 3)));
        // Votes spread over the week, several near its start, so a moving window would drop them.
        for (const [i, p] of posts.entries()) {
          for (const v of people.slice(0, i % 4)) await db.setVote(p.id, v, true, NOW - 7 * DAY + (i + 1) * HOUR);
          if (i % 2) await db.setVote(p.id, people[5]!, true, T0);
        }
        const expected = await ids({ sort: "trending" });
        const seen: number[] = [];
        let cursor: string | null = null;
        let now = NOW;
        do {
          const page = await list({ sort: "trending", limit: 2, cursor, now });
          seen.push(...page.posts.map((p) => p.id));
          cursor = page.nextCursor;
          now += 2 * DAY;
        } while (cursor);
        expect(seen).toEqual(expected);
        expect(new Set(seen).size).toBe(7);
        // A cursor from another sort isn't a trending cursor.
        const top = await list({ sort: "top", limit: 1 });
        await expect(list({ sort: "trending", cursor: top.nextCursor })).rejects.toBeInstanceOf(InvalidCursor);
      });

      it("works with a status filter, search words and the admin's hidden view", async () => {
        const [a, b, admin] = [await user("a"), await user("b"), await user("admin")];
        const planned = await post(a, "Dark mode", T0);
        const open = await post(a, "Dark theme for charts", T0);
        const hidden = await post(a, "Dark hidden", T0);
        const other = await post(a, "Export", T0);
        await db.moderatePost(planned.id, admin, { status: "planned" }, T0);
        await db.setVote(open.id, b, true, NOW - HOUR);
        await db.setVote(other.id, b, true, NOW - HOUR);
        await db.setVote(hidden.id, b, true, NOW - HOUR);
        await db.moderatePost(hidden.id, admin, { hidden: true }, T0);
        expect(await ids({ sort: "trending" })).toEqual([other.id, open.id, planned.id]);
        expect(await ids({ sort: "trending", status: "planned" })).toEqual([planned.id]);
        expect(await ids({ sort: "trending", query: "dark" })).toEqual([open.id, planned.id]);
        expect(await ids({ sort: "trending", hidden: true, moderation: true })).toEqual([hidden.id]);
      });
    });

    describe("moderation", () => {
      it("lists hidden posts only when asked, and counts them only in the admin view", async () => {
        const a = await user("a");
        const visible = await post(a, "Visible", T0);
        const hidden = await post(a, "Hidden", T0 + 1);
        await hidePost(hidden.id);
        const publicPage = await list();
        expect(publicPage.counts).toEqual({ all: 1, open: 1, planned: 0, in_progress: 0, done: 0, declined: 0 });
        expect(publicPage.posts[0]).not.toHaveProperty("hidden");
        const adminPage = await list({ moderation: true });
        expect(adminPage.posts.map((p) => [p.id, p.hidden])).toEqual([[visible.id, false]]);
        expect(adminPage.counts).toMatchObject({ all: 1, open: 1, hidden: 1 });
        const hiddenPage = await list({ hidden: true, moderation: true });
        expect(hiddenPage.posts.map((p) => [p.id, p.hidden])).toEqual([[hidden.id, true]]);
        expect(hiddenPage.counts).toMatchObject({ all: 1, hidden: 1 });
      });

      it("shows hidden posts only to the admin view of a post, with their history", async () => {
        const [a, admin] = [await user("a"), await user("admin", "Rae T.")];
        const p = await post(a, "Idea", T0);
        await db.moderatePost(p.id, admin, { hidden: true }, T0 + MINUTE);
        expect(await db.getPost(p.id, null)).toBeNull();
        const seen = await db.getPost(p.id, null, { includeHidden: true });
        expect(seen).toMatchObject({ id: p.id, hidden: true });
        expect(seen?.history).toEqual([
          { kind: "hidden", status: null, by: { displayName: "Rae T." }, at: new Date(T0 + MINUTE).toISOString() },
        ]);
        expect(await db.getPost(9999, null, { includeHidden: true })).toBeNull();
      });

      it("applies status, visibility and text together and records who and when", async () => {
        const [a, admin] = [await user("a"), await user("admin", "Rae T.")];
        const p = await post(a, "Idea", T0, "Old details");
        const at = T0 + MINUTE;
        const changed = await db.moderatePost(
          p.id,
          admin,
          { status: "planned", hidden: true, title: "Better title", details: "New details" },
          at,
        );
        expect(changed).toMatchObject({
          title: "Better title",
          details: "New details",
          status: "planned",
          hidden: true,
          author: { displayName: "a" },
          updatedAt: new Date(at).toISOString(),
        });
        const by = { displayName: "Rae T." };
        expect(changed?.history?.map((e) => [e.kind, e.status, e.by, e.at])).toEqual(
          expect.arrayContaining([
            ["status", "planned", by, new Date(at).toISOString()],
            ["hidden", null, by, new Date(at).toISOString()],
            ["edited", null, by, new Date(at).toISOString()],
          ]),
        );
        expect(changed?.history).toHaveLength(3);
        expect(changed?.moderation).toEqual({
          status: { kind: "status", status: "planned", by, at: new Date(at).toISOString() },
          visibility: { kind: "hidden", status: null, by, at: new Date(at).toISOString() },
        });
      });

      it("records nothing and keeps updatedAt for a change that changes nothing", async () => {
        const [a, admin] = [await user("a"), await user("admin")];
        const p = await post(a, "Idea", T0, "Details");
        const same = await db.moderatePost(
          p.id,
          admin,
          { status: "open", hidden: false, title: "Idea", details: "Details" },
          T0 + MINUTE,
        );
        expect(same).toMatchObject({ status: "open", hidden: false, updatedAt: new Date(T0).toISOString() });
        expect(same?.history).toEqual([]);
        expect(await db.moderatePost(p.id, admin, {}, T0 + MINUTE)).toMatchObject({ id: p.id });
      });

      it("shows the latest status and visibility change on each post in the admin list", async () => {
        const [a, admin, other] = [await user("a"), await user("admin", "Rae T."), await user("other", "Jules M.")];
        const p = await post(a, "Idea", T0);
        await db.moderatePost(p.id, admin, { status: "planned" }, T0 + 1);
        await db.moderatePost(p.id, other, { status: "in_progress" }, T0 + 2);
        await db.moderatePost(p.id, admin, { hidden: true }, T0 + 3);
        await db.moderatePost(p.id, other, { hidden: false }, T0 + 4);
        const [row] = (await list({ moderation: true })).posts;
        expect(row?.moderation).toEqual({
          status: {
            kind: "status",
            status: "in_progress",
            by: { displayName: "Jules M." },
            at: new Date(T0 + 2).toISOString(),
          },
          visibility: {
            kind: "unhidden",
            status: null,
            by: { displayName: "Jules M." },
            at: new Date(T0 + 4).toISOString(),
          },
        });
        const full = await db.getPost(p.id, null, { includeHidden: true });
        expect(full?.history?.map((e) => e.kind)).toEqual(["unhidden", "hidden", "status", "status"]);
        // An untouched post has no record yet.
        await post(a, "Untouched", T0 + 5);
        const untouched = (await list({ moderation: true, sort: "new" })).posts[0];
        expect(untouched?.moderation).toEqual({ status: null, visibility: null });
      });

      it("moves a post between status filters and counts at once", async () => {
        const [a, admin] = [await user("a"), await user("admin")];
        const p = await post(a, "Idea", T0);
        await db.moderatePost(p.id, admin, { status: "done" }, T0 + 1);
        expect((await list({ status: "open" })).posts).toEqual([]);
        const done = await list({ status: "done" });
        expect(done.posts.map((x) => x.id)).toEqual([p.id]);
        expect(done.counts).toMatchObject({ all: 1, open: 0, done: 1 });
      });

      it("keeps votes through hiding and brings them back on unhiding", async () => {
        const [a, b, admin] = [await user("a"), await user("b"), await user("admin")];
        const p = await post(a, "Idea", T0);
        await db.setVote(p.id, b, true, T0);
        await db.moderatePost(p.id, admin, { hidden: true }, T0 + 1);
        expect(await db.setVote(p.id, b, false, T0 + 2)).toBeNull();
        expect((await list()).posts).toEqual([]);
        expect((await db.getPost(p.id, b, { includeHidden: true }))?.voteCount).toBe(2);
        await db.moderatePost(p.id, admin, { hidden: false }, T0 + 3);
        expect(await db.getPost(p.id, b)).toMatchObject({ voteCount: 2, voted: true });
        expect((await list()).counts.all).toBe(1);
      });

      it("returns null for a missing post", async () => {
        expect(await db.moderatePost(9999, await user("admin"), { status: "done" }, T0)).toBeNull();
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

      it("accepts a handoff token ID once when it's used many times at once", async () => {
        const results = await Promise.all(Array.from({ length: 10 }, () => db.useHandoff("jti-race", T0 + MINUTE)));
        expect(results.filter(Boolean)).toHaveLength(1);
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

    describe("images", () => {
      // Image records are optional: an adapter without `images` skips these.
      let images: ImageRecords;
      beforeEach(({ skip }) => {
        if (!db.images) skip();
        images = db.images!;
      });
      let n = 0;
      // Image IDs are 22 URL-safe characters.
      const upload = async (uploaderId: number, at = T0, size = { width: 800, height: 600 }) => {
        const id = `img${String(++n).padStart(19, "0")}`;
        await images.add({ id, uploaderId, type: "image/png", size: 1234, ...size }, at);
        return id;
      };
      const withImages = (authorId: number, ids: string[], at = T0) =>
        db.createPost(authorId, { title: "With images", details: "", images: ids }, at);

      it("attaches the author's uploads in order, and lists and counts them", async () => {
        const a = await user("a");
        const first = await upload(a, T0, { width: 1600, height: 900 });
        const second = await upload(a, T0, { width: 600, height: 1300 });
        expect(await images.find(first)).toEqual({
          id: first,
          type: "image/png",
          size: 1234,
          postId: null,
          hidden: false,
          removed: false,
          removedBy: null,
        });
        const created = await withImages(a, [second, first], T0 + MINUTE);
        expect(created.imageCount).toBe(2);
        expect(created.images).toEqual([
          { id: second, url: `/api/images/${second}`, width: 600, height: 1300 },
          { id: first, url: `/api/images/${first}`, width: 1600, height: 900 },
        ]);
        expect((await db.getPost(created.id, null))?.images?.map((i) => i.id)).toEqual([second, first]);
        expect((await list()).posts[0]).toMatchObject({ id: created.id, imageCount: 2 });
        expect(await images.find(first)).toMatchObject({ postId: created.id, hidden: false, removed: false });
        expect(await images.find("missing0000000000000000")).toBeNull();
      });

      it("leaves image fields out of posts without images", async () => {
        const a = await user("a");
        const plain = await post(a, "Plain", T0);
        expect(plain).not.toHaveProperty("images");
        expect(plain).not.toHaveProperty("imageCount");
        expect((await list()).posts[0]).not.toHaveProperty("imageCount");
      });

      it("attaches all the images or none, and only the author's own live, unattached uploads", async () => {
        const [a, b] = [await user("a"), await user("b")];
        const mine = await upload(a);
        const theirs = await upload(b);
        await expect(withImages(a, [mine, theirs])).rejects.toBeInstanceOf(InvalidImages);
        await expect(withImages(a, [mine, "missing0000000000000000"])).rejects.toBeInstanceOf(InvalidImages);
        // An upload older than the expiry can't be attached any more.
        const old = await upload(a, T0 - IMAGE_UPLOAD_TTL);
        await expect(withImages(a, [mine, old])).rejects.toBeInstanceOf(InvalidImages);
        const five = [mine, await upload(a), await upload(a), await upload(a), await upload(a)];
        await expect(withImages(a, five)).rejects.toBeInstanceOf(InvalidImages);
        // Nothing was written: no post, and the uploads are still free.
        expect((await list()).counts.all).toBe(0);
        expect(await images.find(mine)).toMatchObject({ postId: null });
        const used = await withImages(a, [mine]);
        await expect(withImages(a, [mine])).rejects.toBeInstanceOf(InvalidImages);
        expect((await list()).posts.map((p) => p.id)).toEqual([used.id]);
      });

      it("counts images on hidden posts in the admin view and marks their records hidden", async () => {
        const a = await user("a");
        const id = await upload(a);
        const created = await withImages(a, [id]);
        await hidePost(created.id);
        expect(await images.find(id)).toMatchObject({ postId: created.id, hidden: true });
        expect((await list({ hidden: true, moderation: true })).posts[0]).toMatchObject({ imageCount: 1 });
        expect((await db.getPost(created.id, null, { includeHidden: true }))?.images).toHaveLength(1);
      });

      it("removes one image: it's no longer listed or counted, and the history says who and when", async () => {
        const [a, admin] = [await user("a"), await user("admin", "Rae T.")];
        const [one, two] = [await upload(a), await upload(a)];
        const created = await withImages(a, [one, two]);
        await db.moderatePost(created.id, admin, { status: "planned" }, T0 + 1);
        const at = T0 + MINUTE;
        const after = await images.remove(created.id, one, admin, at);
        expect(after?.images?.map((i) => i.id)).toEqual([two]);
        expect(after?.imageCount).toBe(1);
        expect(after?.history).toEqual([
          { kind: "image_removed", status: null, by: { displayName: "Rae T." }, at: new Date(at).toISOString() },
          { kind: "status", status: "planned", by: { displayName: "Rae T." }, at: new Date(T0 + 1).toISOString() },
        ]);
        expect((await list()).posts[0]?.imageCount).toBe(1);
        // Who removed it, for the image.removed webhook event once the removal is final.
        expect(await images.find(one)).toMatchObject({
          removed: true,
          removedBy: { hostUserId: "admin", displayName: "Rae T." },
        });
        expect(await images.find(two)).toMatchObject({ removed: false, removedBy: null });
        // Again, or on another post: nothing to remove.
        expect(await images.remove(created.id, one, admin, at)).toBeNull();
        expect(await images.remove(created.id + 1, two, admin, at)).toBeNull();
        const last = await images.remove(created.id, two, admin, at + 1);
        expect(last).not.toHaveProperty("images");
        expect((await list()).posts[0]).not.toHaveProperty("imageCount");
      });

      it("puts a removed image back within the Undo window, and drops its history event", async () => {
        const [a, admin] = [await user("a"), await user("admin")];
        const id = await upload(a);
        const created = await withImages(a, [id]);
        await db.setVote(created.id, admin, true, T0);
        const removed = await images.remove(created.id, id, admin, T0);
        const back = await images.restore(created.id, id, admin, T0 + IMAGE_UNDO_WINDOW - 1);
        expect(back?.images?.map((i) => i.id)).toEqual([id]);
        expect(back?.history).toEqual([]);
        // The same admin view as the removal gave: the admin's own vote, hidden flag and record.
        expect(back).toMatchObject({ voted: true, voteCount: 2, hidden: false });
        const shape = (post: object | null) =>
          Object.keys(post ?? {})
            .filter((key) => key !== "images" && key !== "imageCount")
            .sort();
        expect(shape(back)).toEqual(shape(removed));
        expect(await images.find(id)).toMatchObject({ removed: false, removedBy: null });
        expect(await images.restore(created.id, id, admin, T0)).toBeNull();
        await images.remove(created.id, id, admin, T0);
        expect(await images.restore(created.id, id, admin, T0 + IMAGE_UNDO_WINDOW)).toBeNull();
      });

      it("claims expired uploads and removed images for deletion once, and never a live one", async () => {
        const [a, admin] = [await user("a"), await user("admin")];
        const stale = await upload(a, T0);
        const fresh = await upload(a, T0 + IMAGE_UPLOAD_TTL);
        const [kept, gone] = [await upload(a, T0 + IMAGE_UPLOAD_TTL), await upload(a, T0 + IMAGE_UPLOAD_TTL)];
        const created = await withImages(a, [kept, gone], T0 + IMAGE_UPLOAD_TTL);
        const removedAt = T0 + IMAGE_UPLOAD_TTL;
        await images.remove(created.id, gone, admin, removedAt);
        // Before the delete delay only the expired upload is due.
        expect(await images.claimFiles(removedAt + IMAGE_DELETE_AFTER - 1)).toEqual([stale]);
        const now = removedAt + IMAGE_DELETE_AFTER;
        expect(await images.claimFiles(now)).toEqual([gone]);
        expect(await images.claimFiles(now)).toEqual([]);
        // Claimed: it can't be restored any more, even inside the window it was claimed in.
        expect(await images.restore(created.id, gone, admin, removedAt + 1)).toBeNull();
        // A claim whose delete never finished is claimed again later.
        const retry = now + IMAGE_CLAIM_RETRY + 1;
        expect((await images.claimFiles(retry)).sort()).toEqual([gone, stale].sort());
        await images.forgetFiles([stale, gone], retry);
        expect(await images.find(stale)).toBeNull();
        expect(await images.find(gone)).toMatchObject({
          postId: created.id,
          removed: true,
          removedBy: { hostUserId: "admin", displayName: "admin" },
        });
        expect(await images.find(fresh)).toMatchObject({ postId: null, removed: false });
        expect(await images.find(kept)).toMatchObject({ postId: created.id, removed: false });
        expect(await images.claimFiles(T0 + 2 * IMAGE_UPLOAD_TTL)).toEqual([fresh]);
        // The removal stays in the post's history after its file is gone.
        const seen = await db.getPost(created.id, null, { includeHidden: true });
        expect(seen?.history?.map((e) => e.kind)).toEqual(["image_removed"]);
        expect(seen?.images?.map((i) => i.id)).toEqual([kept]);
      });

      it("never attaches an upload once it's claimed for deletion", async () => {
        const a = await user("a");
        const id = await upload(a, T0);
        expect(await images.claimFiles(T0 + IMAGE_UPLOAD_TTL)).toEqual([id]);
        await expect(withImages(a, [id], T0 + 1)).rejects.toBeInstanceOf(InvalidImages);
        expect((await list()).counts.all).toBe(0);
      });

      it("lets a concurrent attach and claim of one upload settle on one winner", async () => {
        const a = await user("a");
        const id = await upload(a, T0);
        // The upload is still attachable at T0 + TTL - 1 and claimable at T0 + TTL.
        const [attached, claimed] = await Promise.allSettled([
          withImages(a, [id], T0 + IMAGE_UPLOAD_TTL - 1),
          images.claimFiles(T0 + IMAGE_UPLOAD_TTL),
        ]);
        const won = attached.status === "fulfilled";
        expect(claimed.status).toBe("fulfilled");
        expect(won).toBe(claimed.status === "fulfilled" && claimed.value.length === 0);
        // The loser is refused like any unusable image, never with another error.
        expect(attached.status === "fulfilled" || attached.reason instanceof InvalidImages).toBe(true);
        expect((await list()).counts.all).toBe(won ? 1 : 0);
      });

      it("refuses every post racing a claim of its upload with InvalidImages, never another error", async () => {
        const a = await user("a");
        for (let round = 0; round < 5; round++) {
          const ids = [await upload(a, T0 + round), await upload(a, T0 + round)];
          const at = T0 + round + IMAGE_UPLOAD_TTL;
          const [attached] = await Promise.allSettled([
            withImages(a, ids, at - 1),
            images.claimFiles(at),
            images.claimFiles(at),
          ]);
          expect(attached.status === "fulfilled" || attached.reason instanceof InvalidImages).toBe(true);
        }
      });
    });

    describe("comments", () => {
      // Comments are optional: an adapter without `comments` skips these.
      beforeEach(({ skip }) => {
        if (!db.comments) skip();
      });
      const comments = () => db.comments!;
      const page = (postId: number, more: { cursor?: string | null; limit?: number; includeHidden?: boolean } = {}) =>
        comments().list(postId, { cursor: null, limit: 20, includeHidden: false, ...more });

      it("lists a post's recorded changes for its timeline, oldest first, public kinds unless asked for all", async () => {
        const [a, admin, b] = [await user("a", "Maya R."), await user("admin", "Rae T."), await user("b", "Sam O.")];
        const p = await post(a, "Idea", T0);
        const other = await post(a, "Other", T0);
        await db.moderatePost(other.id, admin, { status: "done" }, T0 + MINUTE);
        await db.moderatePost(p.id, admin, { status: "planned" }, T0 + MINUTE);
        await db.moderatePost(p.id, admin, { hidden: true }, T0 + 2 * MINUTE);
        await db.moderatePost(p.id, admin, { hidden: false }, T0 + 2 * MINUTE);
        await db.moderatePost(p.id, admin, { title: "Idea, edited" }, T0 + 3 * MINUTE);
        const spam = await comments().add(p.id, b, "Spam", T0 + 4 * MINUTE);
        await comments().setHidden(spam!.id, true, admin, T0 + 5 * MINUTE);
        await db.moderatePost(p.id, admin, { commentsLocked: true }, T0 + 6 * MINUTE);
        await db.moderatePost(p.id, admin, { commentsLocked: false, status: "in_progress" }, T0 + 7 * MINUTE);
        const at = (minutes: number) => new Date(T0 + minutes * MINUTE).toISOString();
        const by = { displayName: "Rae T." };

        const everyone = await comments().events(p.id, { after: null, upTo: null, includeAdminOnly: false });
        expect(everyone.map(({ id: _id, ...event }) => event)).toEqual([
          { kind: "status", status: "planned", by, at: at(1) },
          { kind: "edited", status: null, by, at: at(3) },
          { kind: "comments_locked", status: null, by, at: at(6) },
          // Two changes saved together come in the order they were recorded.
          expect.objectContaining({ at: at(7) }),
          expect.objectContaining({ at: at(7) }),
        ]);
        expect(
          everyone
            .slice(3)
            .map((e) => e.kind)
            .sort(),
        ).toEqual(["comments_unlocked", "status"]);
        expect(new Set(everyone.map((e) => e.id)).size).toBe(everyone.length);
        expect(everyone.every((e) => /^m\w+$/.test(e.id))).toBe(true);

        const all = await comments().events(p.id, { after: null, upTo: null, includeAdminOnly: true });
        expect(all.map((e) => e.kind)).toEqual([
          "status",
          "hidden",
          "unhidden",
          "edited",
          "comment_hidden",
          "comments_locked",
          ...everyone.slice(3).map((e) => e.kind),
        ]);
        expect(all[4]).toMatchObject({ comment: { id: spam!.id, author: { displayName: "Sam O." } }, at: at(5) });
        // Ids stay the same whichever way they're asked for.
        expect(all.filter((e) => everyone.some((pub) => pub.id === e.id))).toHaveLength(everyone.length);

        // After is exclusive and upTo inclusive.
        const between = await comments().events(p.id, {
          after: T0 + 2 * MINUTE,
          upTo: T0 + 5 * MINUTE,
          includeAdminOnly: true,
        });
        expect(between.map((e) => e.kind)).toEqual(["edited", "comment_hidden"]);
        expect(await comments().events(9999, { after: null, upTo: null, includeAdminOnly: true })).toEqual([]);
      });

      it("adds a post's image removals to its timeline for admins only", async ({ skip }) => {
        if (!db.images) skip();
        const [a, admin] = [await user("a", "Maya R."), await user("admin", "Rae T.")];
        const id = "img0000000000000000tl1";
        await db.images!.add({ id, uploaderId: a, type: "image/png", size: 10, width: 8, height: 8 }, T0);
        const created = await db.createPost(a, { title: "With an image", details: "", images: [id] }, T0);
        await db.moderatePost(created.id, admin, { status: "planned" }, T0 + MINUTE);
        await db.images!.remove(created.id, id, admin, T0 + MINUTE);
        await db.moderatePost(created.id, admin, { status: "done" }, T0 + 2 * MINUTE);
        const all = await comments().events(created.id, { after: null, upTo: null, includeAdminOnly: true });
        expect(all.map((e) => [e.kind, e.id])).toEqual([
          ["status", expect.stringMatching(/^m/)],
          ["image_removed", `i${id}`],
          ["status", expect.stringMatching(/^m/)],
        ]);
        expect(all[1]).toMatchObject({ by: { displayName: "Rae T." }, at: new Date(T0 + MINUTE).toISOString() });
        const everyone = await comments().events(created.id, { after: null, upTo: null, includeAdminOnly: false });
        expect(everyone.map((e) => e.kind)).toEqual(["status", "status"]);
      });

      it("adds comments and lists them oldest first, with their authors", async () => {
        const [a, b] = [await user("a", "Maya R."), await user("b", "Sam O.")];
        const p = await post(a, "Idea", T0);
        const second = await comments().add(p.id, b, "Second, though added first.", T0 + 2 * MINUTE);
        const first = await comments().add(p.id, a, "First.\n\nWith a paragraph.", T0 + MINUTE);
        expect(first).toEqual({
          id: first!.id,
          postId: p.id,
          body: "First.\n\nWith a paragraph.",
          author: { userId: a, hostUserId: "a", displayName: "Maya R." },
          createdAt: new Date(T0 + MINUTE).toISOString(),
          hidden: null,
        });
        const listed = await page(p.id);
        expect(listed.comments.map((c) => c.id)).toEqual([first!.id, second!.id]);
        expect(listed).toMatchObject({ nextCursor: null, count: 2 });
        expect(await comments().find(second!.id)).toEqual(second);
        expect(await comments().find(9999)).toBeNull();
        expect(await comments().postState(p.id)).toEqual({ authorId: a, hidden: false, locked: false });
        expect(await comments().postState(9999)).toBeNull();
      });

      it("pages through comments oldest first, without repeats, and rejects a foreign cursor", async () => {
        const a = await user("a");
        const p = await post(a, "Idea", T0);
        const ids: number[] = [];
        // Two at the same time: the id breaks the tie.
        for (let i = 0; i < 5; i++)
          ids.push((await comments().add(p.id, a, `Comment ${i}`, T0 + Math.floor(i / 2)))!.id);
        const seen: number[] = [];
        let cursor: string | null = null;
        do {
          const next = await page(p.id, { cursor, limit: 2 });
          seen.push(...next.comments.map((c) => c.id));
          expect(next.count).toBe(5);
          cursor = next.nextCursor;
        } while (cursor);
        expect(seen).toEqual(ids);
        await expect(page(p.id, { cursor: "not-a-cursor" })).rejects.toBeInstanceOf(InvalidCursor);
        // A post list's cursor isn't a comment cursor.
        await expect(page(p.id, { cursor: btoa(JSON.stringify([T0, p.id])) })).rejects.toBeInstanceOf(InvalidCursor);
      });

      it("counts visible comments in the list and on the post", async () => {
        const [a, admin] = [await user("a"), await user("admin")];
        const p = await post(a, "Idea", T0);
        const quiet = await post(a, "No comments", T0 + 1);
        expect((await list()).posts.every((row) => row.commentCount === undefined)).toBe(true);
        await comments().add(p.id, a, "One", T0 + 2);
        const two = await comments().add(p.id, a, "Two", T0 + 3);
        await comments().add(p.id, a, "Three", T0 + 4);
        await comments().setHidden(two!.id, true, admin, T0 + 5);
        const rows = (await list({ sort: "new" })).posts;
        expect(rows.find((row) => row.id === p.id)?.commentCount).toBe(2);
        expect(rows.find((row) => row.id === quiet.id)).not.toHaveProperty("commentCount");
        expect((await db.getPost(p.id, null))?.commentCount).toBe(2);
        expect((await page(p.id)).count).toBe(2);
        expect((await page(p.id, { includeHidden: true })).count).toBe(2);
      });

      it("limits a comment to 2,000 characters, not bytes", async () => {
        const a = await user("a");
        const p = await post(a, "Idea", T0);
        expect((await comments().add(p.id, a, "é".repeat(2000), T0))?.body).toHaveLength(2000);
        await expect(comments().add(p.id, a, "é".repeat(2001), T0)).rejects.toBeInstanceOf(Error);
        await expect(comments().add(p.id, a, "", T0)).rejects.toBeInstanceOf(Error);
        expect((await page(p.id)).count).toBe(1);
      });

      it("takes no comment on a locked, hidden or missing post, and records locking", async () => {
        const [a, admin] = [await user("a"), await user("admin", "Rae T.")];
        const p = await post(a, "Idea", T0, "Details");
        const kept = await comments().add(p.id, a, "Before the lock", T0 + 1);
        const locked = await db.moderatePost(p.id, admin, { commentsLocked: true }, T0 + MINUTE);
        expect(locked).toMatchObject({ commentsLocked: true, updatedAt: new Date(T0).toISOString() });
        expect(locked?.history).toEqual([
          {
            kind: "comments_locked",
            status: null,
            by: { displayName: "Rae T." },
            at: new Date(T0 + MINUTE).toISOString(),
          },
        ]);
        expect(await comments().postState(p.id)).toEqual({ authorId: a, hidden: false, locked: true });
        expect(await comments().add(p.id, a, "After the lock", T0 + 2 * MINUTE)).toBeNull();
        // Existing comments stay.
        expect((await page(p.id)).comments.map((c) => c.id)).toEqual([kept!.id]);
        // Locking again records nothing.
        expect((await db.moderatePost(p.id, admin, { commentsLocked: true }, T0 + 3 * MINUTE))?.history).toHaveLength(
          1,
        );
        const unlocked = await db.moderatePost(p.id, admin, { commentsLocked: false }, T0 + 4 * MINUTE);
        expect(unlocked).not.toHaveProperty("commentsLocked");
        expect(unlocked?.history?.map((e) => e.kind)).toEqual(["comments_unlocked", "comments_locked"]);
        expect(await comments().add(p.id, a, "Open again", T0 + 5 * MINUTE)).not.toBeNull();
        await hidePost(p.id);
        expect(await comments().add(p.id, a, "On a hidden post", T0 + 6 * MINUTE)).toBeNull();
        expect(await comments().postState(p.id)).toMatchObject({ hidden: true, locked: false });
        expect(await comments().add(9999, a, "Nowhere", T0)).toBeNull();
      });

      it("hides and unhides a comment, recording each change in the post's history", async () => {
        const [a, b, admin] = [await user("a"), await user("b", "Jonas P."), await user("admin", "Rae T.")];
        const p = await post(a, "Idea", T0);
        const c = (await comments().add(p.id, b, "Spam", T0 + 1))!;
        const hidden = await comments().setHidden(c.id, true, admin, T0 + MINUTE);
        expect(hidden).toEqual({
          comment: { ...c, hidden: { by: { displayName: "Rae T." }, at: new Date(T0 + MINUTE).toISOString() } },
          changed: true,
        });
        // Hiding again changes and records nothing.
        expect((await comments().setHidden(c.id, true, admin, T0 + 2 * MINUTE))?.changed).toBe(false);
        expect((await page(p.id)).comments).toEqual([]);
        expect((await page(p.id, { includeHidden: true })).comments.map((x) => x.hidden?.by)).toEqual([
          { displayName: "Rae T." },
        ]);
        const unhidden = await comments().setHidden(c.id, false, admin, T0 + 3 * MINUTE);
        expect(unhidden).toEqual({ comment: c, changed: true });
        expect((await comments().setHidden(c.id, false, admin, T0 + 4 * MINUTE))?.changed).toBe(false);
        const history = (await db.getPost(p.id, null, { includeHidden: true }))?.history;
        expect(history).toEqual([
          {
            kind: "comment_unhidden",
            status: null,
            comment: { id: c.id, author: { displayName: "Jonas P." } },
            by: { displayName: "Rae T." },
            at: new Date(T0 + 3 * MINUTE).toISOString(),
          },
          {
            kind: "comment_hidden",
            status: null,
            comment: { id: c.id, author: { displayName: "Jonas P." } },
            by: { displayName: "Rae T." },
            at: new Date(T0 + MINUTE).toISOString(),
          },
        ]);
        expect(await comments().setHidden(9999, true, admin, T0)).toBeNull();
      });

      it("deletes a comment only for its author, with its record entries", async () => {
        const [a, b, admin] = [await user("a"), await user("b"), await user("admin")];
        const p = await post(a, "Idea", T0);
        const c = (await comments().add(p.id, b, "Mine", T0 + 1))!;
        await comments().setHidden(c.id, true, admin, T0 + 2);
        expect(await comments().delete(c.id, a)).toBe(false);
        expect(await comments().delete(c.id, admin)).toBe(false);
        expect(await comments().delete(c.id, b)).toBe(true);
        expect(await comments().delete(c.id, b)).toBe(false);
        expect(await comments().find(c.id)).toBeNull();
        expect((await db.getPost(p.id, null, { includeHidden: true }))?.history).toEqual([]);
      });

      it("deletes a post's comments with the post", async () => {
        const a = await user("a");
        const p = await post(a, "Idea", T0);
        const other = await post(a, "Other", T0);
        const gone = (await comments().add(p.id, a, "Goes with the post", T0 + 1))!;
        const stays = (await comments().add(other.id, a, "Stays", T0 + 1))!;
        await deletePost(p.id);
        expect(await comments().find(gone.id)).toBeNull();
        expect(await comments().find(stays.id)).toEqual(stays);
        expect((await list()).posts.map((row) => [row.id, row.commentCount])).toEqual([[other.id, 1]]);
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
