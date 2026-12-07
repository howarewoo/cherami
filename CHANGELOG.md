# Changelog

All notable changes to Cher Ami. Versions follow [Semantic Versioning](https://semver.org/); each release is a `vX.Y.Z` tag that hosts install with `pnpm add github:howarewoo/cherami#vX.Y.Z`. To release, rename `Unreleased` to the version and date (`## [0.1.0] - 2027-01-15`), merge that to main, and run `pnpm release` (see the README).

## [Unreleased]

### Added

- `cherami init` writes a new board's files into the current folder: `src/worker.ts`, `wrangler.jsonc`, `.gitignore`, `cherami.config.ts`, a starter `theme.css` and `logo.svg`, and `dev` and `deploy` scripts in `package.json` that apply the D1 migrations (`--local`, then `--remote`) before `wrangler dev` and `wrangler deploy`. It asks for the board's address, your app's name and address and whether people sign in through it, or takes every answer as a flag (`--origin`, `--name`, `--app-url`, `--sign-in`/`--no-sign-in`, `--jwks-url`, `--issuer`, `--sign-in-url`, `--admin` and `--yes`), so a script or agent can run it. It never overwrites an existing file without `--force`, doesn't change your app (with sign-in, it prints the `cherami/host` code your app's server needs) and ends with the next steps. The docs' Quick start now uses it, and the new "The cherami command" reference shows what it writes.
- `cherami upgrade` moves a board to the newest release tag, or `--to vX.Y.Z`. It finds the tags with `git ls-remote` (no token), installs with the folder's package manager (pnpm, npm, Yarn or Bun, from the lockfile) and prints the changelog sections in between, with breaking changes and new migrations called out. `--check` only reports, with exit code 0 when current and 2 when a newer release exists, for a scheduled CI job. It never applies migrations or deploys.

### Fixed

- The header's brand label (such as "Feedback") now sits on the same text baseline as the product name, with any brand font or size. The logo stays centred against the name, and the header's height and position are unchanged.

### Contributors

These change only how the repository is developed. What hosts install is unchanged.

- CI runs on GitHub-hosted runners for every pull request and push to main: `pnpm check`, the landing page build, `pnpm build:package` and the `dist/` manifest check. A pull request's CI run, not local checks, is now the merge gate. The release workflow runs on a GitHub-hosted runner too and creates the GitHub release only when `pnpm release` hasn't.
- The landing page and docs deploy as the `cherami` Worker, at https://cherami.adam-nathaniel-woo.workers.dev, once Workers Builds is connected as `apps/landing/README.md` describes.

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
