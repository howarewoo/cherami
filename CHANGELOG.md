# Changelog

All notable changes to Cher Ami. Versions follow [Semantic Versioning](https://semver.org/); each release is a `vX.Y.Z` tag that hosts install with `pnpm add github:howarewoo/cherami#vX.Y.Z`. To release, rename `Unreleased` to the version and date (`## [0.1.0] - 2027-01-15`), merge that to main, and run `pnpm release` (see the README).

## [Unreleased]

### Added

- A read-only MCP server at `/mcp` on every board, so agents (Claude, Codex and other MCP clients) can read it with no keys or sign-in: `list_posts` (Top or New, a status, a word search and paging), `get_post` and `board_info`. It shows only what a signed-out visitor sees: never hidden posts, voters or admin data. Each IP address can make 60 requests a minute. See the docs' "Connect an agent".
- `mcp` in `cherami.config.ts`: `false` turns `/mcp` off (it answers 404). On by default.
- `query` in the database adapter's `listPosts`: a case-insensitive word search over titles and details, at most 200 characters. The contract suite in `cherami/testing` checks it, so a custom database adapter needs to support it.

### Changed

- The repository layout: the landing page and docs moved from `apps/site` to `apps/landing` (package `cherami-landing`), and the board's dev server, local D1 database, seed and preview moved from `packages/cherami` to `apps/app` (package `cherami-app`). `packages/cherami` is now the library only. Releases and what hosts install are unchanged.
- One root `pnpm dev` (Turborepo) starts the board on http://localhost:5173, the stand-in host on http://localhost:5174 and the landing page and docs on http://localhost:4321, with labelled output, and Ctrl-C stops all three. It creates and seeds the local database the first time, and after that only applies pending migrations. `pnpm dev:host` is gone; the stand-in host runs with `pnpm dev`, or alone with `pnpm --filter cherami-demo-host dev`. The local database now lives in `apps/app/.wrangler/`; to keep existing local data, move `packages/cherami/.wrangler/` there before the first run.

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
