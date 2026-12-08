import { a as resolveConfig, n as brandUrl } from "./resolve-DGv9A2_e.js";
import { a as decodeCursor, c as sqlDatabase, d as InvalidHandoff, f as SignInUnavailable, i as d1Database, l as toEvent, n as createApp, o as detail, r as jwtAuth, s as postPage, t as createHandler, u as queryWords } from "./handler-CNst-Bi0.js";
import { n as TRENDING_WINDOW, t as InvalidCursor } from "./database-Bs-bO6q_.js";
// src/worker/factory.ts
/**
* A host's board Worker: `export default createWorker(config)` in the host's Worker entry.
* The config is the host's `cherami.config.ts`, checked once when the Worker starts. Local brand
* files are served from /brand/, where `cherami build` copies them beside the prebuilt UI.
* Pass `adapters` to replace the built-in D1 database or signed-token sign-in. It's the Cloudflare
* entry to the same routes `createHandler` serves anywhere else.
*/
function createWorker(config, adapters = {}) {
	const app = createApp(adapters, resolveConfig(config, brandUrl));
	return { fetch: (request, env, ctx) => app.fetch(request, env, ctx) };
}
// src/worker/libsql/index.ts
/**
* The libSQL database adapter, for a local SQLite file or a Turso database. It runs the D1
* adapter's SQL (the two are both SQLite) and uses the same migrations, applied with
* `cherami migrate`. A batch is one write transaction, as in D1.
*/
function libsqlDatabase(client) {
	const statement = (sql, args = []) => ({
		sql,
		args,
		bind: (...values) => statement(sql, values),
		first: async () => (await client.execute({
			sql,
			args
		})).rows[0] ?? null,
		run: async () => ({ meta: { changes: (await client.execute({
			sql,
			args
		})).rowsAffected } })
	});
	return sqlDatabase({
		prepare: (sql) => statement(sql),
		async batch(statements) {
			return (await client.batch(statements.map(({ sql, args }) => ({
				sql,
				args
			})), "write")).map((result) => ({ results: Array.from(result.rows) }));
		}
	});
}
// src/worker/postgres/index.ts
const INT8 = 20;
const BOOL = 16;
const AZ = "'ABCDEFGHIJKLMNOPQRSTUVWXYZ'";
const az = "'abcdefghijklmnopqrstuvwxyz'";
/**
* The Postgres database adapter, for Neon, Supabase or any Postgres, over a `pg` Pool. Its schema
* lives in ./migrations, the same tables as the SQLite migrations, applied with `cherami migrate`.
* It never names a prepared statement, so it works through transaction-mode poolers (Neon's
* pooled URL, Supabase's pooler). Writes that must happen together run in one transaction.
*/
function postgresDatabase(pool) {
	const query = async (db, sql, values = []) => rows(await db.query(numbered(sql), values));
	const first = async (sql, values = []) => (await query(pool, sql, values))[0] ?? null;
	async function transaction(work) {
		const client = await pool.connect();
		let broken = false;
		try {
			await client.query("BEGIN");
			const result = await work(client);
			await client.query("COMMIT");
			return result;
		} catch (error) {
			await client.query("ROLLBACK").catch(() => broken = true);
			throw error;
		} finally {
			client.release(broken);
		}
	}
	return {
		listPosts: (postQuery) => listPosts(pool, postQuery),
		getPost: (id, viewerId, options) => getPost(pool, id, viewerId, options?.includeHidden ?? false),
		async moderatePost(id, actorId, change, now) {
			const sets = [];
			const setValues = [];
			const differs = [];
			const differValues = [];
			const events = [];
			const field = (column, value) => {
				sets.push(`${column} = ?`);
				setValues.push(value);
				differs.push(`${column} <> ?`);
				differValues.push(value);
			};
			if (change.status !== void 0) {
				events.push([
					"status",
					change.status,
					"status <> ?",
					[change.status]
				]);
				field("status", change.status);
			}
			if (change.hidden !== void 0) {
				events.push([
					change.hidden ? "hidden" : "unhidden",
					null,
					"hidden <> ?",
					[change.hidden]
				]);
				field("hidden", change.hidden);
			}
			const edits = ["title", "details"].filter((key) => change[key] !== void 0);
			if (edits.length) {
				events.push([
					"edited",
					null,
					edits.map((key) => `${key} <> ?`).join(" OR "),
					edits.map((key) => change[key])
				]);
				for (const key of edits) field(key, change[key]);
			}
			if (!sets.length) return getPost(pool, id, actorId, true);
			return await transaction(async (db) => {
				if (!(await query(db, "SELECT 1 FROM posts WHERE id = ? FOR UPDATE", [id])).length) return false;
				for (const [kind, status, differ, values] of events) await query(db, `INSERT INTO moderation_events (post_id, actor_id, kind, status, created_at)
             SELECT id, ?::bigint, ?::text, ?::text, ?::bigint FROM posts WHERE id = ? AND (${differ})`, [
					actorId,
					kind,
					status,
					now,
					id,
					...values
				]);
				await query(db, `UPDATE posts SET ${sets.join(", ")}, updated_at = CASE WHEN ${differs.join(" OR ")} THEN ?::bigint ELSE updated_at END
           WHERE id = ?`, [
					...setValues,
					...differValues,
					now,
					id
				]);
				return true;
			}) ? getPost(pool, id, actorId, true) : null;
		},
		async upsertUser(user, now) {
			const row = await first(`INSERT INTO users (host_user_id, display_name, created_at, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (host_user_id) DO UPDATE SET display_name = excluded.display_name, updated_at = excluded.updated_at
         RETURNING id`, [
				user.hostUserId,
				user.displayName,
				now,
				now
			]);
			if (!row) throw new Error("user upsert returned no row");
			return row.id;
		},
		async createPost(authorId, input, now) {
			const post = await getPost(pool, await transaction(async (db) => {
				const [inserted] = await query(db, "INSERT INTO posts (title, details, author_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?) RETURNING id", [
					input.title,
					input.details,
					authorId,
					now,
					now
				]);
				if (!inserted) throw new Error("post insert returned no row");
				await query(db, "INSERT INTO votes (post_id, user_id, created_at) VALUES (?, ?, ?)", [
					inserted.id,
					authorId,
					now
				]);
				return inserted.id;
			}), authorId, false);
			if (!post) throw new Error("new post not found");
			return post;
		},
		async setVote(postId, userId, voted, now) {
			if (!await first("SELECT 1 FROM posts WHERE id = ? AND NOT hidden", [postId])) return null;
			return {
				voted,
				voteCount: await transaction(async (db) => {
					if (voted) await query(db, "INSERT INTO votes (post_id, user_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", [
						postId,
						userId,
						now
					]);
					else await query(db, "DELETE FROM votes WHERE post_id = ? AND user_id = ?", [postId, userId]);
					const [row] = await query(db, "SELECT vote_count FROM posts WHERE id = ?", [postId]);
					return row?.vote_count ?? 0;
				})
			};
		},
		async useHandoff(tokenId, expiresAt) {
			return (await pool.query("INSERT INTO handoff_tokens (jti, expires_at) VALUES ($1, $2) ON CONFLICT DO NOTHING", [tokenId, expiresAt])).rowCount === 1;
		},
		async createSession(session, now) {
			await query(pool, "INSERT INTO sessions (id_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)", [
				session.idHash,
				session.userId,
				now,
				session.expiresAt
			]);
		},
		async findSession(idHash, now) {
			const row = await first(`SELECT s.user_id, s.expires_at, u.host_user_id, u.display_name
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.id_hash = ? AND s.expires_at > ?`, [idHash, now]);
			return row ? {
				userId: row.user_id,
				hostUserId: row.host_user_id,
				displayName: row.display_name,
				expiresAt: row.expires_at
			} : null;
		},
		async extendSession(idHash, expiresAt) {
			await query(pool, "UPDATE sessions SET expires_at = ? WHERE id_hash = ?", [expiresAt, idHash]);
		},
		async deleteSession(idHash) {
			await query(pool, "DELETE FROM sessions WHERE id_hash = ?", [idHash]);
		},
		async countRequest(key, windowStart, expiresAt) {
			return (await first(`INSERT INTO rate_limits (key, window_start, count, expires_at) VALUES (?, ?, 1, ?)
         ON CONFLICT (key, window_start) DO UPDATE SET count = rate_limits.count + 1
         RETURNING count`, [
				key,
				windowStart,
				expiresAt
			]))?.count ?? 0;
		},
		async pruneExpired(now) {
			await Promise.all([
				"DELETE FROM handoff_tokens WHERE jti IN (SELECT jti FROM handoff_tokens WHERE expires_at < ? LIMIT 100)",
				"DELETE FROM sessions WHERE id_hash IN (SELECT id_hash FROM sessions WHERE expires_at < ? LIMIT 100)",
				`DELETE FROM rate_limits WHERE (key, window_start) IN
           (SELECT key, window_start FROM rate_limits WHERE expires_at < ? LIMIT 100)`
			].map((sql) => query(pool, sql, [now])));
		}
	};
}
/** `?` placeholders as Postgres's `$1`, `$2`…, so the SQL reads like the SQLite adapter's. */
const numbered = (sql) => {
	let n = 0;
	return sql.replace(/\?/g, () => `$${++n}`);
};
/** Rows with bigints (ids, times, counts) as numbers and booleans as 0 or 1, as SQLite returns them. */
function rows(result) {
	const convert = result.fields.filter((field) => field.dataTypeID === INT8 || field.dataTypeID === BOOL);
	if (convert.length) for (const row of result.rows) for (const { name, dataTypeID } of convert) {
		const value = row[name];
		if (value !== null) row[name] = dataTypeID === INT8 ? Number(value) : value ? 1 : 0;
	}
	return result.rows;
}
const votedColumn = (viewerId) => viewerId === null ? "" : ", EXISTS (SELECT 1 FROM votes v WHERE v.post_id = p.id AND v.user_id = ?) AS voted";
const latestEvent = (kinds) => `(SELECT json_build_object('kind', e.kind, 'status', e.status, 'display_name', a.display_name, 'created_at', e.created_at)::text
    FROM moderation_events e JOIN users a ON a.id = e.actor_id
    WHERE e.post_id = p.id AND e.kind IN (${kinds}) ORDER BY e.id DESC LIMIT 1)`;
const moderationColumns = (moderation) => moderation ? `, p.hidden, ${latestEvent("'status'")} AS last_status, ${latestEvent("'hidden', 'unhidden'")} AS last_visibility` : "";
/** Lower case for A to Z only, as SQLite's LIKE ignores case. */
const foldAz = (text) => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
async function listPosts(pool, query) {
	const { viewerId, limit, sort } = query;
	const cursor = query.cursor === null ? null : decodeCursor(sort, query.cursor);
	const trending = sort === "trending";
	const windowEnd = trending && cursor ? cursor[4] : query.now;
	const keys = trending ? [
		"p.recent",
		"p.vote_count",
		"p.created_at",
		"p.id"
	] : [sort === "top" ? "p.vote_count" : "p.created_at", "p.id"];
	const where = [query.hidden ? "p.hidden" : "NOT p.hidden"];
	const params = [];
	if (query.status) {
		where.push("p.status = ?");
		params.push(query.status);
	}
	const words = queryWords(query.query);
	if (words.length) {
		const fold = (column) => `strpos(translate(${column}, ${AZ}, ${az}), w) > 0`;
		where.push(`NOT EXISTS (SELECT 1 FROM unnest(?::text[]) w WHERE NOT (${fold("p.title")} OR ${fold("p.details")}))`);
		params.push(words.map(foldAz));
	}
	if (cursor) {
		where.push(`(${keys.join(", ")}) < (${keys.map(() => "?").join(", ")})`);
		params.push(...cursor.slice(0, keys.length));
	}
	const source = trending ? `(SELECT posts.*, (SELECT COUNT(*) FROM votes v WHERE v.post_id = posts.id AND v.created_at > ? AND v.created_at <= ?) AS recent FROM posts)` : "posts";
	const sourceParams = trending ? [windowEnd - TRENDING_WINDOW, windowEnd] : [];
	const list = pool.query(numbered(`SELECT p.id, p.title, p.details, p.status, p.vote_count, u.display_name, p.created_at, p.updated_at${trending ? ", p.recent" : ""}${votedColumn(viewerId)}${moderationColumns(query.moderation ?? false)}
       FROM ${source} p JOIN users u ON u.id = p.author_id
       WHERE ${where.join(" AND ")}
       ORDER BY ${keys.map((key) => `${key} DESC`).join(", ")}
       LIMIT ?`), [
		...viewerId === null ? [] : [viewerId],
		...sourceParams,
		...params,
		limit + 1
	]);
	const counts = pool.query("SELECT hidden, status, COUNT(*) AS count FROM posts GROUP BY hidden, status");
	const [listed, counted] = await Promise.all([list, counts]);
	return postPage(query, rows(listed), rows(counted), windowEnd);
}
async function getPost(pool, id, viewerId, includeHidden) {
	const select = pool.query(numbered(`SELECT p.id, p.title, p.details, p.status, p.vote_count, u.display_name, p.created_at, p.updated_at${votedColumn(viewerId)}${moderationColumns(includeHidden)}
       FROM posts p JOIN users u ON u.id = p.author_id
       WHERE p.id = ?${includeHidden ? "" : " AND NOT p.hidden"}`), [...viewerId === null ? [] : [viewerId], id]);
	if (!includeHidden) {
		const [row] = rows(await select);
		return row ? detail(row) : null;
	}
	const history = pool.query(`SELECT e.kind, e.status, a.display_name, e.created_at
     FROM moderation_events e JOIN users a ON a.id = e.actor_id
     WHERE e.post_id = $1 ORDER BY e.id DESC LIMIT 50`, [id]);
	const [selected, events] = await Promise.all([select, history]);
	const [row] = rows(selected);
	if (!row) return null;
	return {
		...detail(row),
		history: rows(events).map(toEvent)
	};
}
export { InvalidCursor, InvalidHandoff, SignInUnavailable, TRENDING_WINDOW, createHandler, createWorker, d1Database, jwtAuth, libsqlDatabase, postgresDatabase };
