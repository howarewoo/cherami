# Changelog

All notable changes to Cher Ami. Versions follow [Semantic Versioning](https://semver.org/); each release is a `vX.Y.Z` tag that hosts install with `pnpm add github:howarewoo/cherami#vX.Y.Z`. To release, rename `Unreleased` to the version and date (`## [0.1.0] - 2027-01-15`), merge that to main, and run `pnpm release` (see the README).

## [Unreleased]

A Trending sort sits between Top and New: the posts with the most votes in the last 7 days. Top stays the default. And a board can now run on a plain Node server with a libSQL database (a SQLite file or Turso) or Postgres (Neon, Supabase or any Postgres), in Docker, on Fly, Railway, Render or any VPS, or on Vercel with Turso or Postgres. Cloudflare stays the default, and Workers hosts change nothing.

To upgrade, apply the new migration (`0004_trending.sql`, an index on votes) before you deploy. A custom database adapter must handle `sort: "trending"` and the new `now` field in `listPosts` (below).

### Added

- `cherami/node`: `serve({ config, database })` runs the board on a Node 22 server. It serves the files `cherami build` writes with the same content types and cache headers as Workers static assets, and answers every request as the configured `origin`, so sign-in and cookies work behind a proxy or TLS terminator. `clientIpHeader` names the header a proxy puts the client's address in, for the per-address rate limits. `nodeAssets(directory)` is its static file server on its own: it lists the build output once when it starts (and says to run `cherami build` when it's missing), serves only those files, keeps one copy of each, and redirects other spellings of a path (`//`, `%2f`) to the plain one, as Workers does.
- `libsqlDatabase(client)`, exported from `cherami`: a database adapter for a `@libsql/client` client, on a local `file:` database or Turso. It runs the D1 adapter's SQL on the same migrations (a batch is one transaction in both) and passes the contract suite. Install `@libsql/client` beside `cherami` to use it; Workers hosts don't need it.
- `postgresDatabase(pool)`, exported from `cherami`: a database adapter for Postgres, on Neon, Supabase or any Postgres server, over a `pg` `Pool` (or anything with its `query` and `connect`, such as `@neondatabase/serverless`). It passes the same contract suite as D1 and libSQL, with the same search, length limits, times and order of ties, runs writes that belong together in one transaction, and never names a prepared statement, so it works through Neon's pooled URL and Supabase's transaction pooler. Its migrations, the same schema as the SQLite ones (`0001` to `0004`), ship in `dist/migrations-postgres`. Install `pg` beside `cherami` to use it; Workers hosts don't need it, and the Workers entry never imports it.
- `cherami migrate` also migrates Postgres: give it a `postgres://` or `postgresql://` URL. Each migration runs in one transaction under a lock, so two deploys migrating at once take turns, and is recorded in `cherami_migrations` as on libSQL.
- The Node deploy guide covers Postgres: connection strings for Neon, Supabase and your own server, TLS, and pooling on serverless platforms. `examples/node-host` runs on Postgres as well as libSQL.
- `cherami migrate [--database <url>]` applies the board's pending migrations to a Node host's libSQL database (`DATABASE_URL` by default, with `DATABASE_AUTH_TOKEN` for Turso), each in a transaction, and records them in `cherami_migrations`, so a second run changes nothing. Run it from your deploy script: the server never applies migrations, and `init` and `upgrade` don't run it.
- `createHandler(config, { database, auth, assets })`, exported from `cherami`: the board as a function from a standard `Request` to a `Response`, with no Cloudflare types, for other platforms. Each request can pass a `waitUntil` and the client's IP address. `createWorker` is now the Cloudflare entry built on the same routes, with the same call, `adapters` and `wrangler.jsonc` as before.
- New guide, "Deploy on a Node server", with a Dockerfile, a libSQL file or Turso, and a custom domain behind a proxy; the adapter and CLI references cover `createHandler`, `serve`, `libsqlDatabase` and `cherami migrate`. `examples/node-host` is a working Node host.
- `cherami/vercel`: `createFunction({ config, database })` is the board as a Vercel Function on the Node.js runtime, the default export of a file in `api/`. Vercel's CDN serves the files `cherami build` writes, with the same content types and cache headers as Workers static assets, through the routes in the guide's `vercel.json`. The function answers every request as the configured `origin`, takes the client's address from Vercel's forwarded header, and hands the clean-up after each write to Vercel's `waitUntil` (from `@vercel/functions`, which a Vercel host installs); a failure is logged and never fails the request. The database is Turso through `@libsql/client/web`, or Postgres through Neon's pooled URL or Supabase's transaction pooler with one small `pg` pool per instance (a CA certificate, such as Supabase's, comes from `DATABASE_CA_CERT`, which `cherami migrate` reads too); `cherami migrate` runs in the build command, never when the function starts.
- New guide, "Deploy on Vercel": the function, `vercel.json`, environment variables, choosing the database, migrations in the build, and the custom domain `feedback.<domain>` as the sign-in `origin`. `examples/vercel-host` is a working Vercel host, on Turso or Postgres.
- `cherami init` writes a new board's files into the current folder: `src/worker.ts`, `wrangler.jsonc`, `.gitignore`, `cherami.config.ts`, a starter `theme.css` and `logo.svg`, and `dev` and `deploy` scripts in `package.json` that apply the D1 migrations (`--local`, then `--remote`) before `wrangler dev` and `wrangler deploy`. It asks for the board's address, your app's name and address and whether people sign in through it, or takes every answer as a flag (`--origin`, `--name`, `--app-url`, `--sign-in`/`--no-sign-in`, `--jwks-url`, `--issuer`, `--sign-in-url`, `--admin` and `--yes`), so a script or agent can run it. It never overwrites an existing file without `--force`, doesn't change your app (with sign-in, it prints the `cherami/host` code your app's server needs) and ends with the next steps. The docs' Quick start now uses it, and the new "The cherami command" reference shows what it writes.
- `cherami upgrade` moves a board to the newest release tag, or `--to vX.Y.Z`. It finds the tags with `git ls-remote` (no token), installs with the folder's package manager (pnpm, npm, Yarn or Bun, from the lockfile) and prints the changelog sections in between, with breaking changes and new migrations called out. `--check` only reports, with exit code 0 when current and 2 when a newer release exists, for a scheduled CI job. It never applies migrations or deploys.
- Trending, between Top and New: posts ranked by the votes they received in the last 7 days, then by total votes, then the newer post. `?sort=trending` opens it, and it survives a reload and Back; `/` still opens on Top. On phones the sort is now a compact menu beside the status menu, and each option says what it means. Desktop keeps the segmented control, now Top / Trending / New.
- Labels `sortTrending` ("Trending") and the phone menu's `sortTopHint` ("Most votes"), `sortTrendingHint` ("Most votes this week") and `sortNewHint` ("Newest first"), which brands can override like the others. Page parts `data-ca="sort-menu"`, `sort-menu-button`, `sort-menu-list`, `sort-menu-option` and `sort-menu-hint`.
- `GET /api/posts?sort=trending`, with status filters, the admin's Hidden view and cursors, and `sort: "trending"` in the MCP's `list_posts`. An unknown sort's 400 now says `sort must be top, trending or new`.
- Migration `0004_trending.sql`: an index on `votes (post_id, created_at)` that keeps the count of a post's recent votes cheap.
- `jwtAuth({ origin, host, keys })` takes an optional in-process key source: a function returning your app's public key set, such as `publicJwks` from `cherami/host`. With it, the board never fetches `host.jwksUrl`, so a host that serves the board from its own Worker by hostname doesn't fetch its own domain. The keys are cached, reloaded for an unknown `kid` (at most every 30 seconds) and kept for 24 hours if the source fails, like fetched keys. `host.jwksUrl` can be left out when an auth adapter supplies the keys; without keys, `jwtAuth` (and so every request to a board using the built-in sign-in) fails with a message saying to set it. Hosts that don't pass `keys` change nothing: `jwtAuth({ origin, host })` with the resolved config compiles and works as before. Only code that reads the resolved `host.jwksUrl` itself sees its type widen to `string | null`, null when the config leaves it out. The sign-in guide has a new section, "Mount the board in your own Worker".
- **Custom database adapters must handle `trending`.** `PostQuery.sort` can be `"trending"`, and `PostQuery.now` (required) is the time the 7-day window (`TRENDING_WINDOW`, exported from `cherami`) counts back from. A trending cursor must pin that window, so later pages count the same votes whatever `now` they get. The contract suite in `cherami/testing` checks all of it, including paging while the clock moves on.

### Changed

- The board drops NUL characters (U+0000) from post titles and details, admins' edits, search words and display names, and refuses a sign-in whose user ID or token ID has one (logged as `cherami: rejected handoff token: an ID has a NUL character`). Postgres can't store NUL, so this keeps every database adapter storing and finding the same text.
- Background clean-up after a write (expired sessions, sign-in tokens and rate-limit counters) runs on platforms without `waitUntil` too, unawaited: a failure is logged as `cherami: pruning expired rows failed` and never delays or fails the response.
- The board's page is branded with plain string edits of the prebuilt `index.html` instead of Workers' `HTMLRewriter`, so every platform serves the same page. On Workers the page is unchanged.

### Fixed

- The header's brand label (such as "Feedback") now sits on the same text baseline as the product name, with any brand font or size. The logo stays centred against the name, and the header's height and position are unchanged.

### Contributors

These change only how the repository is developed. What hosts install is unchanged.

- CI runs on GitHub-hosted runners for every pull request and push to main: `pnpm check`, the landing page build, `pnpm build:package` and the `dist/` manifest check. A pull request's CI run, not local checks, is now the merge gate. The release workflow runs on a GitHub-hosted runner too and creates the GitHub release only when `pnpm release` hasn't.
- CI runs the Postgres adapter's contract suite and migrations against a real Postgres 17 in a service container, and the Node host smoke test once on libSQL and once on Postgres. A test fails when a SQLite migration has no Postgres migration with the same number, so the dialects can't drift. The `dist/` manifest check also refuses a Workers entry that imports `pg`. Locally, set `CHERAMI_TEST_POSTGRES_URL` to a Postgres server to run the Postgres tests; without it they're skipped.
- CI has a second job, "Node host smoke test": it builds the package and runs `examples/node-host` on a libSQL file, signing in through a stand-in host, posting, voting, moderating and reading `/mcp`. The `dist/` manifest check also requires every entry point, and refuses a build whose Workers entry imports Node-only code.
- CI has a third job, "Vercel host smoke test": it runs `vercel build` on `examples/vercel-host` with no Vercel account or token, serves the build output locally, once over libSQL's own server (sqld, in Docker) standing in for Turso and once on Postgres, compares its static files with Workers static assets, and signs in, posts, votes, moderates and reads `/mcp`, checking the API and `/mcp` keep their own cache headers. The manifest check also keeps `@vercel/functions` out of the Workers entry.
- The landing page and docs deploy as the `cherami` Worker, at https://cherami.adam-nathaniel-woo.workers.dev, once Workers Builds is connected as `apps/landing/README.md` describes.
- The docs header's "Docs" label now sits on the Cher Ami name's baseline, like the board's brand label. The landing and docs headers share one wordmark rule (`apps/landing/src/styles/wordmark.css`).
- The landing build fails in Workers Builds when `SITE_ORIGIN` is missing, instead of deploying a Worker that answers every request with a 404, and rejects an origin with a trailing slash. Local and GitHub CI builds still fall back to `http://site.localhost:8787`.

## [0.2.0] - 2026-12-07

Boards now serve a read-only MCP server at `/mcp`, so agents can read posts, statuses and votes.

To upgrade, install `github:howarewoo/cherami#v0.2.0` in the board and in your app's server if it uses `cherami/host`, then deploy. There are no new migrations and no config or Wrangler changes: `/mcp` is on as soon as you deploy, so set `mcp: false` first if you don't want it. A custom database adapter needs to support `query` (below).

### Added

- A read-only MCP server at `/mcp` on every board, so agents (Claude, Codex and other MCP clients) can read it with no keys or sign-in: `list_posts` (Top or New, a status, a word search and paging), `get_post` and `board_info`. It shows only what a signed-out visitor sees: never hidden posts, voters or admin data. Each IP address can make 60 requests a minute. See the docs' "Connect an agent".
- `mcp` in `cherami.config.ts`: `false` turns `/mcp` off (it answers 404). On by default.
- `query` in the database adapter's `listPosts`: a case-insensitive word search over titles and details, at most 200 characters. The contract suite in `cherami/testing` checks it, so a custom database adapter needs to support it.

### Contributors

These change only how the repository is developed. What hosts install is unchanged.

- The landing page and docs moved from `apps/site` to `apps/landing` (`cherami-landing`), and the board's dev server, local D1 database, seed and preview moved from `packages/cherami` to `apps/app` (`cherami-app`). `packages/cherami` is now the library only.
- One root `pnpm dev` (Turborepo) starts the board (http://localhost:5173), the stand-in host (http://localhost:5174) and the landing page and docs (http://localhost:4321), and creates and seeds the local database on the first run. `pnpm dev:host` is gone. The local database is now in `apps/app/.wrangler/`; move `packages/cherami/.wrangler/` there to keep existing local data.

## [0.1.0] - 2026-12-07

The first release.

### Added

- The public board: Top and New, a status filter that doubles as the roadmap, and a page for each post.
- Sign-in through the host app with a short-lived signed token, then posting and voting.
- Admin moderation from the board itself: set a post's status, hide it (with Undo) and unhide it, edit its title and details, a Hidden filter, and a change record of each admin change that only admins see.
- `createWorker`, the board Worker factory: it takes the host's `cherami.config.ts` and serves the prebuilt UI.
- D1 migrations that hosts apply with Wrangler, from `node_modules/cherami/dist/migrations`.
- The database and auth adapter interfaces, the built-in D1 and signed-token adapters, and the database adapter contract suite (`cherami/testing`).
- `cherami/host`, for the host's server: checks the board's return URL, mints the handoff token and serves the JWKS. Works in Workers and Node. It publishes only the public members of RSA, EC and OKP keys.
- The `cherami` command: `cherami build` assembles the UI and brand files for Wrangler, and `cherami theme` turns W3C Design Tokens into `theme.css`.
- The theme contract (`--ca-*` custom properties), including motion durations per part and the sort control's shape, and the brand config, including `files` for a host's fonts.
