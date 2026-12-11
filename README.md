# Cher Ami

A self-hosted feedback board. Each project deploys its own board, usually at `feedback.<domain>`, as one Cloudflare Worker with one D1 database, on a Node server (Docker, Fly, Railway, Render or any VPS) with a libSQL database (a SQLite file or Turso) or Postgres (Neon, Supabase or any Postgres), or on Vercel with Turso or Postgres. Anyone can read the board. People already signed in to the host app arrive signed in, with no second login, and can post suggestions and vote; the board has no accounts of its own. Admins named in the config moderate it from the board itself.

It has the public board (Top, Trending or New, filtered by status, which doubles as the roadmap, and searchable), the post page, posting and voting through a sign-in handoff from the host app, optional image uploads (up to 4 per post, in an R2 bucket, an S3-compatible bucket or a private Vercel Blob store), and a theme contract that lets a host restyle everything from its own design system. The docs for host projects are in `apps/landing/content/docs/`, served at `/docs/` on the project site.

Ideas and requests: [the feedback board](https://feedback.cher-ami.workers.dev). Found a bug? [Open a GitHub issue](https://github.com/woostack-labs/cherami/issues).

## Quick start

The full walkthrough, with a check after each step, is the docs' [Quick start](apps/landing/content/docs/quick-start.mdx) (served at `/docs/quick-start/` on the docs site). In short, for a host app called Lantern, with Node 22.18 or later and pnpm 10:

1. Install a release tag in its own folder. Releases are git tags; there's no npm package:

   ```sh
   mkdir -p apps/feedback && cd apps/feedback
   pnpm init && pnpm pkg set type=module
   pnpm add github:woostack-labs/cherami#v0.7.0
   pnpm add -D wrangler
   ```

2. Write the board's files with `pnpm exec cherami init`. It asks for your app's name and addresses (or takes them as flags: `--name Lantern --app-url http://localhost:8788 --yes`) and writes `src/worker.ts`, a `wrangler.jsonc` that runs `cherami build` and points the D1 `migrations_dir` at `node_modules/cherami/dist/migrations`, `.gitignore`, `cherami.config.ts` ([Configure a board](#configure-a-board)), `theme.css` and `logo.svg`, plus `dev` and `deploy` scripts in `package.json` that apply the migrations first. It never overwrites a file without `--force`.
3. Run it: `pnpm dev` applies the migrations locally, then runs `wrangler dev`.
4. In the host's server, publish a signing key and add the sign-in route with `cherami/host` (`publicJwks`, `jwksResponse` and `handoffRedirect`; see [Sign in through the host app](#sign-in-through-the-host-app)). `init` prints the code.
5. To deploy, `wrangler d1 create`, put the `database_id` in `wrangler.jsonc`, set `url` to the board's address and add its route, and `pnpm run deploy` (it applies the migrations with `--remote`, then runs `wrangler deploy`). The board stays in its own Worker either way: on its own hostname (`url: "https://feedback.lantern.example"`) the route is a Custom Domain, `{ "pattern": "feedback.lantern.example", "custom_domain": true }`; on a path of the app's site (`url: "https://lantern.example/feedback"`) it's two zone routes, `lantern.example/feedback` and `lantern.example/feedback/*`, each with `"zone_name": "lantern.example"`. `cherami init --url <address>` writes the matching route. The docs' [Serve the board on a path](apps/landing/content/docs/guides/path.mdx) covers the path.
6. After each deploy, `pnpm exec cherami check https://feedback.lantern.example` tests the live board and the sign-in route end to end, and names the problem when something's wrong (exit code 1). With `CHERAMI_SECRET` from the environment or `.dev.vars`, it also signs a test user in and out.

To upgrade, run `pnpm exec cherami upgrade`. It installs the newest release tag with the folder's package manager and prints the [CHANGELOG.md](CHANGELOG.md) sections in between, with breaking changes and new migrations called out; `--to vX.Y.Z` picks a version, and `--check` only reports (exit code 0 when current, 2 when a newer release exists). It never applies migrations or deploys: run `pnpm run deploy` (or apply the migrations with `--remote`, then `wrangler deploy`) when you're ready. Every command and option is in the docs' [The cherami command](apps/landing/content/docs/reference/cli.mdx).

### On a Node server

The board also runs on a plain Node server with libSQL. Install `@libsql/client` beside the release, write `cherami.config.ts` yourself, and start it with `serve` from `cherami/node`:

```ts
import { createClient } from "@libsql/client";
import { libsqlDatabase } from "cherami";
import { serve } from "cherami/node";
import config from "./cherami.config.ts";

await serve({ config, database: libsqlDatabase(createClient({ url: process.env.DATABASE_URL! })), port: 3000 });
```

Run `cherami build`, then `cherami migrate` (it reads `DATABASE_URL`, and `DATABASE_AUTH_TOKEN` for Turso) from your deploy script before each new version starts; the server never applies migrations itself. The docs' [Deploy on a Node server](apps/landing/content/docs/guides/node.mdx) has the whole setup, a Dockerfile and running behind a proxy. `examples/node-host` is a working one.

### On Vercel

The board also runs as a Vercel Function, with its files on Vercel's CDN and its data in Turso or Postgres. Install `@vercel/functions` and `@libsql/client` (or `pg`) beside the release, and export the function from `api/board.ts`:

```ts
import { createClient } from "@libsql/client/web";
import { libsqlDatabase } from "cherami";
import { createFunction } from "cherami/vercel";
import config from "../cherami.config.ts";

export default createFunction({ config, database: libsqlDatabase(createClient({ url: process.env.DATABASE_URL! })) });
```

A `vercel.json` routes the board's pages to the function and serves `cherami build`'s output with Workers' content types and cache headers, and its build command runs `cherami build --out public && cherami migrate`; the function never applies migrations. With Postgres, pass `postgresDatabase(pool)` from one small `pg` pool per instance, through Neon's pooled URL or Supabase's transaction pooler. The docs' [Deploy on Vercel](apps/landing/content/docs/guides/vercel.mdx) has the whole setup and the custom domain. `examples/vercel-host` is a working one.

## Develop

Requirements: Node 22.18 or later and pnpm 10.

```sh
pnpm install && pnpm dev
```

`pnpm dev` runs `turbo run dev`, which starts three apps in one terminal, each line labelled with its package:

- http://localhost:5173: the board (`apps/app`, `cherami-app`). Vite with the Cloudflare plugin runs the Worker, the API and the web app together against the local D1 database in `apps/app/.wrangler/`. The port is fixed: if 5173 is taken, it stops with an error rather than moving.
- http://localhost:5174: the stand-in host (`examples/demo-host/dev-host.mjs`, `cherami-demo-host`). It plays the host app: its sign-in route is `signInHandler` from `cherami/host`, it lets you pick who to sign in as, and sends you back to the board with a handoff token signed with the secret it shares with the board. That secret, `CHERAMI_SECRET`, is made on the first run in `apps/app/.dev.vars` (git ignores it), where the board's Worker reads it too.
- http://localhost:4321: the landing page and docs (`apps/landing`, `cherami-landing`).

Before the board starts, `apps/app/scripts/dev-db.ts` gets the local database ready. A new database is migrated and seeded with sample posts (including one hidden post). An existing one only gets its pending migrations, so your local posts and votes stay. Ctrl-C stops all three.

Each app also runs on its own with `pnpm --filter <name> dev` (`cherami-app`, `cherami-demo-host` or `cherami-landing`). To reset the sample data, run `pnpm --filter cherami-app db:seed`, which clears the tables first. To run the built Worker with Wrangler instead of Vite:

```sh
pnpm --filter cherami-app preview  # vite build, then wrangler dev
```

The board app runs the library from source, through its workspace-only `cherami/dev/*` exports (the Worker, the web app and the Vite plugin), with the example host config in `examples/demo-host/`. Point `CHERAMI_CONFIG` at another `cherami.config.ts` to build with it.

To build the installable package (`dist/` at the repository root: the prebuilt UI, the JavaScript and types, the theme contract and the migrations), run `pnpm build:package`. Releases do this for you; see [Releasing](#releasing).

## Check

```sh
pnpm lint          # Oxlint, plus Stylelint's token-only rule for component CSS
pnpm format:check  # Oxfmt (pnpm format writes)
pnpm typecheck     # TypeScript
pnpm test          # Vitest: Worker and D1 (in workerd), web app, theme contract, Node, libSQL and Postgres
pnpm check         # all of the above
```

CI (`.github/workflows/ci.yml`) runs on GitHub-hosted runners for every pull request and every push to main, and can be started by hand. It runs `pnpm check` (with the Postgres tests, on a Postgres service container), the landing page build, `pnpm build:package` and the `dist/` manifest check, the same as `pnpm release`. The manifest check also refuses a build whose Workers entry (`dist/lib/index.js` and what it imports) pulls in Node-only code. Every smoke test runs the same board at its own host (`https://feedback.example.test`) and at a path (`https://example.test/feedback`), changing only its `url` and its route, and loads it in headless Chrome, which must ask for nothing outside the board (it needs Chrome; set `CHROME_PATH` if it's somewhere unusual). One job runs the demo board (`apps/app` with `examples/demo-host`'s config) in workerd through `wrangler dev`, with local D1 and R2 and no Cloudflare account: `pnpm --filter cherami-demo-host smoke`. Another builds the package and runs `examples/node-host`'s smoke test on it: the board on a libSQL file, and again on Postgres, signed in through a stand-in host, posting, voting, moderating, uploading an image to a local stand-in for an S3-compatible bucket and answering `/mcp`. Run it locally with `pnpm build:package && pnpm --filter cherami-node-host smoke`, with `DATABASE_URL` set to an empty Postgres database for the Postgres run. A third job runs `vercel build` on `examples/vercel-host` with no Vercel account or token (with `vercel.json`, and with `vercel-path.json` at the path), then serves the build output locally (`serve-output.ts`), once over libSQL's server in Docker standing in for Turso and once on Postgres: it compares the static files with Workers static assets and signs in, posts, votes, moderates and reads `/mcp`. Run it with `pnpm build:package && pnpm --filter cherami-vercel-host smoke` (it needs Docker), with `DATABASE_URL` set to an empty Postgres database for the Postgres run. A pull request's CI run is the merge gate.

## Layout

```
packages/cherami/  the library that releases ship; it has no dev server of its own
  src/worker/      Hono API and the app shell, on any platform
    handler.ts     createHandler: the board as a Request-to-Response handler; factory.ts wraps it for Workers
    board.ts       the one config loader: a request's board settings and the platform's inputs
    database.ts    the database adapter interface
    d1/            the SQLite SQL and its migrations, for the built-in D1 adapter
    libsql/        the libSQL adapter, running d1/'s SQL over a libSQL client
    postgres/      the Postgres adapter over a pg Pool, and its migrations
    auth.ts        the auth adapter interface
    handoff.ts     the built-in auth adapter: the host's signed token (jwks.ts caches its keys)
    identity.ts    the one place for request identity and permission checks (getViewer, can)
    session.ts     the session cookie; rate-limit.ts per-user limits
  src/web/         React app (Base UI primitives, plain CSS)
  src/theme/       theme contract: every --ca-* property with its default
  src/config/      brand config types, defaults and resolution
  src/host/        cherami/host: the host's token, return URL check and JWKS helpers
  src/node/        cherami/node: serve (the board on a Node HTTP server) and nodeAssets (its static files)
  src/vercel/      cherami/vercel: createFunction (the board as a Vercel Function)
  src/cli/         the cherami command: init (a new board's files), upgrade (a newer release), build (UI
                   plus brand files), theme (design tokens) and migrate (a Node host's migrations)
  src/index.ts     the package entry: createWorker, createHandler, the adapters and their defaults
  build/           Vite plugin that reads cherami.config.ts at build time
apps/app/          the board as a runnable app with the example config: dev server, local D1, seed/
apps/landing/      the project's landing page and docs (Astro, Fumadocs); see apps/landing/README.md
apps/feedback/     Cher Ami's own feedback board, a host on a release tag with GitHub sign-in; see apps/feedback/README.md
examples/demo-host/  example host: config, theme.css, custom.css, logo, favicon, dev-host.mjs, tokens/; smoke.ts is CI's Workers test
examples/node-host/  example host on a Node server with libSQL, run on the built package; smoke.ts is CI's test
examples/vercel-host/  example host on Vercel with Turso or Postgres, built with `vercel build`; smoke.ts is CI's test
scripts/release.ts   pnpm release
docs/theming.md      theme contract, brand config and data attributes
```

## Configure a board

A host writes `cherami.config.ts`:

```ts
import { defineConfig } from "cherami/config";

export default defineConfig({
  url: "https://feedback.example.com", // or a path on your site: "https://example.com/feedback"
  name: "Example",
  label: "Feedback",
  logo: { src: "./logo.svg", srcDark: "./logo-dark.svg", alt: "" },
  favicon: "./favicon.svg",
  backLink: { label: "Back to Example", href: "https://example.com" },
  theme: "./theme.css", // sets any --ca-* properties
  customCss: "./custom.css", // optional, loaded last
  files: ["./fonts/example-sans.woff2"], // optional: fonts and other files the theme loads
  colorScheme: "system", // or "light" / "dark"
  labels: { statuses: { done: "Shipped" } },
  // Sign-in through the host app (leave it out for a read-only board). The board checks tokens
  // with CHERAMI_SECRET, a secret it shares with the app, set as a Worker secret or environment
  // variable and never here. For a key pair instead, add jwksUrl (and issuer, recommended).
  host: {
    signInUrl: "https://example.com/sign-in?next={returnTo}",
    adminUserIds: ["user_123"], // host user IDs that may moderate the board
  },
});
```

`url` is the board's public address and the one setting for where it lives: its own host (`https://feedback.example.com`) or a path on an existing one (`https://example.com/feedback`). Pages, the prebuilt UI's files, `/brand/`, the API, `/mcp`, image URLs, the session cookie and sign-in all follow it, so moving the board means changing `url` and its route. At a path, `/feedback` redirects (307) to `/feedback/` and the board answers nothing outside its path. The address is an `http(s)` URL with no query, fragment or user info, and a path of letters, digits, `-`, `_` and `.` (no `.` or `..` segments); a trailing slash is dropped and the path keeps its case. `origin`, the setting before `url`, still works for a board at the root of its host, so existing configs keep working; it can't have a path, and a config sets one or the other. The docs' [configuration reference](apps/landing/content/docs/reference/configuration.mdx#where-the-board-lives) has the details.

Every visible string can be changed through `labels`; see `packages/cherami/src/config/defaults.ts` for the full list. Local paths are relative to the config file. The logo, favicon, theme, custom CSS and `files` are served from `/brand/` under the board's address (`/feedback/brand/` at a path) under their file names, so a theme loads a font listed in `files` with `url("./example-sans.woff2")`.

The theme contract, the light and dark rules and the stable `data-ca` attributes are documented in [docs/theming.md](docs/theming.md).

## Sign in through the host app

The host app signs people in; the board trusts a short-lived token from the host's server. By default the host signs it with a secret it shares with the board, `CHERAMI_SECRET` (HS256, at least 32 bytes, used as it is; `cherami init` makes one in `.dev.vars`). `signInHandler` from `cherami/host` is the host's whole sign-in route: `signInHandler({ boardUrl, secret, getUser, signIn })` returns a fetch handler (`boardUrl` is the board's `url`; `boardOrigin`, its earlier name, still works). A key pair, with the public keys at `host.jwksUrl`, is still supported.

1. A visitor who tries to vote or post sees "Sign in with <app>". The board stores a one-time random state in the tab and opens `host.signInUrl`, with `{returnTo}` replaced by the encoded board URL to come back to: always on the board's address (its `url`), with the state in a `cherami_state` query parameter. A vote they tried is remembered and applied when they come back.
2. The host signs them in if needed. Then, on its server, it **must**:
   1. Parse `returnTo` and check that its origin (scheme, host and port) is exactly the board's and, for a board at a path, that its path is the board's path or under it, by whole segments (a board at `/feedback` refuses `/feedbackx` and `/feedback/../other`). If it isn't, stop: never mint a token or redirect anywhere else. A string-prefix check isn't enough (`https://feedback.example.com.evil.example` starts with `https://feedback.example.com`). Without this check, anyone could send a signed-in user to the sign-in URL with their own return address and collect a valid token.
   2. Read `cherami_state` from `returnTo` and sign it into the token as the `nonce` claim. If it's missing, stop.
   3. Mint the token below and redirect to `<returnTo>#token=<jwt>`. The token is in the URL fragment, so it never reaches the board's server logs.
3. The page removes the token and the state from the address bar. It exchanges the token with `POST /api/session` only if the state matches a sign-in this tab started in the last 10 minutes, and the server checks that the token's `nonce` is that state. A token nobody in this tab asked for is dropped, so a link can't sign someone in as somebody else. The board then sets a session cookie.

The token is a JWT signed with the shared secret (HS256), or with a key published at `host.jwksUrl` (with a `kid` header). HS256 is checked only with `CHERAMI_SECRET` and only when it's set; public-key algorithms only against the key set, with `host.algorithms`; `none` never. A board with both accepts both. Its claims:

| Claim   | Value                                                      |
| ------- | ---------------------------------------------------------- |
| `sub`   | The host's user ID (up to 255 characters)                  |
| `name`  | The display name shown on posts (trimmed to 80 characters) |
| `aud`   | The board's address: its `url`, with no trailing slash     |
| `iss`   | `host.issuer`, when set                                    |
| `iat`   | Issued at                                                  |
| `exp`   | At most 2 minutes after `iat`                              |
| `jti`   | A unique ID; each token is accepted once                   |
| `nonce` | The `cherami_state` from `returnTo`                        |

Any other claim, such as an email, is ignored and never stored. An expired, reused, wrong-audience, wrong-state or badly signed token gets "Please sign in again". With a key pair, the host's keys are cached for their `max-age` (5 to 60 minutes; 10 by default) and refetched once for an unknown `kid`, so keys can rotate; if the host can't be reached, reading still works and sign-in says to try again. `cherami/host` mints these tokens and checks `returnTo` (see the docs' [Connect sign-in](apps/landing/content/docs/guides/sign-in.mdx)). A board refuses a `CHERAMI_SECRET` under 32 bytes when it starts.

The session cookie is `__Host-cherami_session`: HttpOnly, Secure, SameSite=Lax, 30 days, renewed while in use. A board at a path uses `__Secure-cherami_session` with `Path=/feedback/` instead, since `__Host-` requires `Path=/`. D1 stores only its SHA-256. Every write must carry the board's own `Origin`. Browsers accept Secure cookies on `http://localhost` (Chrome and Firefox; Safari may not), so local sign-in works there.

Limits: titles 1 to 120 characters, details up to 5,000. Each user can post 5 times in 10 minutes and 20 times a day, and change votes 60 times a minute; each address can exchange 20 tokens a minute and make 60 MCP requests a minute. A refused request gets 429 with `Retry-After` and doesn't count against the longer windows. Expired counters, sessions and token IDs are pruned after every write.

API: `GET`, `POST` and `DELETE /api/session`; `GET /api/posts` with `sort` (`top`, `trending` or `new`), `status`, `q` (a search: a post matches when every word is in its title or details, in any case; at most 200 characters, longer gets 400) and the previous page's `cursor`, where counts ignore `q` and `status`; `POST /api/posts` (a new post goes live at once with its author's vote); `PUT` and `DELETE /api/posts/:id/vote` (idempotent). Lists and the post page include `voted` for a signed-in viewer.

## MCP for agents

Every board serves a read-only MCP server at `/mcp` under its address (stateless Streamable HTTP, JSON responses), so an agent can read it with no keys: `list_posts` (sort, status, a word search and the cursor, in the same order as `GET /api/posts`), `get_post` and `board_info`. It always answers as the anonymous viewer, whatever cookie or token comes with the request, so hidden posts, voters and admin data never reach it. `mcp: false` in the config turns it off (404). How to connect is in the docs' [Connect an agent](apps/landing/content/docs/guides/mcp.mdx); the server is `src/worker/mcp.ts`.

## Moderation

Admins are the signed-in users whose host user ID the auth adapter's `isAdmin` accepts; the built-in adapter checks `host.adminUserIds`. They get a More (⋯) menu on each post for its status, edits and hiding, and a Hidden filter. How to moderate is in the docs' [Moderate the board](apps/landing/content/docs/guides/moderation.mdx). Every admin route asks `can(viewer, "admin")` on the server: a visitor gets 401 and a signed-in non-admin 403.

- `PATCH /api/posts/:id` with any of `status` (one of the five), `hidden` (true or false), `title` and `details` (the posting limits) changes the post and records each real change with who made it and when, in one transaction. It answers the admin view of the post.
- `GET /api/posts?hidden=true` lists hidden posts, with the usual sort and cursor.
- For admins, lists also carry `hidden` and the latest status and visibility change on each post, and `counts.hidden`; the post page also returns hidden posts, with their full history.

A hidden post drops out of every public list, status filter, count and Top order, its page is a 404 and it can't be voted on. Its votes are kept, so unhiding brings it back with the same count.

## Adapters

Storage, uploaded files and sign-in sit behind three small interfaces, so a host can bring its own. Three database adapters ship, D1, libSQL and Postgres, three file storage adapters, R2, S3-compatible and Vercel Blob, and one auth adapter.

- **Database adapter** (`src/worker/database.ts`): every read and write the board makes, from listing posts to sessions and rate-limit counters. Routes and the web app never touch D1 directly. The built-in adapter is D1 (`src/worker/d1/`), which owns the SQL migrations. The libSQL adapter (`src/worker/libsql/`) runs the same SQL and migrations over a libSQL client, so a schema change is written once for both. The Postgres adapter (`src/worker/postgres/`) has its own SQL and migrations with the same numbers; a test fails when a SQLite migration has no Postgres counterpart, so a schema change lands in both dialects in the same pull request. Any adapter must pass the shared contract suite in `packages/cherami/test/worker/database-contract.ts`, which the D1 adapter runs in `d1-database.test.ts`, the libSQL adapter, in memory and on a file, in `test/node/libsql-database.test.ts`, and the Postgres adapter in `test/node/postgres-database.test.ts`. The Postgres tests need a server: set `CHERAMI_TEST_POSTGRES_URL` (say `postgres://postgres:postgres@127.0.0.1:5433/postgres` for a throwaway `docker run -d --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:5433:5432 postgres:17`); without it they're skipped locally. CI always runs them on a Postgres service container.
- **File storage adapter** (`src/worker/storage.ts`): `put`, `get` and `delete` for uploaded images, under the board's own random IDs. The board checks every file and decides who may read it; the adapter only keeps bytes. `r2Storage` is the built-in one on a Worker (the `IMAGES` binding). `s3Storage` (`src/worker/s3.ts`, the `cherami/s3` entry) signs S3 requests with `aws4fetch`, and `vercelBlobStorage` (`src/worker/vercel-blob.ts`, `cherami/vercel-blob`) uses `@vercel/blob` on a private store; both packages are optional peer dependencies that only those entries import, and the `dist/` manifest check refuses a build where any other entry imports them. Every adapter passes `test/worker/storage-contract.ts`: R2 in `r2-storage.test.ts`, S3 against a local stand-in (`test/node/s3-stand-in.ts`) and Blob against an in-memory stand-in for the SDK, so no test calls a cloud service.
- **Auth adapter** (`src/worker/auth.ts`): `verifyHandoff(credential, now)` turns the host's handoff into a verified user (host user ID and display name, plus a single-use token ID, its expiry, and the sign-in state the host signed in), and `isAdmin(user)` answers the admin question that `can()` asks. The built-in adapter is the signed-token handoff below (`jwtAuth` in `src/worker/handoff.ts`), used whenever the config has `host`. To write another, throw `InvalidHandoff` for a credential that is expired, forged or malformed, and `SignInUnavailable` when it can't be checked right now. The board handles everything after that: single use, the user record, the session and the cookie.

A host passes its own through `createWorker`, which hands them to the one config loader, `loadBoard`. Each is a function of the Worker's bindings and the board config:

```ts
import { createWorker } from "cherami";
import config from "../cherami.config";

export default createWorker(config, {
  database: (env, board) => myDatabase(env), // a Database; it must pass the contract suite below
  auth: (env, board) => myAuth(board), // an AuthAdapter, or null for a read-only board
});
```

On a Node server, `serve` from `cherami/node` takes them as `database` and `auth`, and on Vercel, so does `createFunction` from `cherami/vercel`; any other platform can pass them to `createHandler(config, { database, auth, assets })`, which takes a standard `Request` and returns a `Response`.

The package exports both interfaces (`Database`, `AuthAdapter`), the built-in adapters (`d1Database`, `libsqlDatabase`, `postgresDatabase`, `jwtAuth`) and the errors they throw. A host tests its own database adapter with the shared contract suite in Vitest:

```ts
import { databaseContract } from "cherami/testing";

databaseContract("my adapter", async () => ({
  db: await freshEmptyDatabase(),
  hidePost: async (id) => markHidden(id), // moderation isn't in the interface yet
}));
```

The D1 and libSQL adapters' migrations are in `node_modules/cherami/dist/migrations`: Wrangler applies them to D1, and `cherami migrate` to libSQL. The Postgres adapter's are in `node_modules/cherami/dist/migrations-postgres`, applied by `cherami migrate` for a `postgres://` URL.

## Releasing

Versions follow semver. Each release is a `vX.Y.Z` tag, a section in [CHANGELOG.md](CHANGELOG.md) and a GitHub release with that section as its notes. There's no npm package.

**What a tag holds.** A git install gets the repository's files, not a build. So a release tag points at a release commit: the released main commit plus the built package in `dist/` (the prebuilt UI, the JavaScript and types, the theme contract and the migrations) and a `package.json` for installing it. Main never holds build output. The alternative, building in a `prepare` script, would make every host install the whole workspace's build tools, and pnpm 10 refuses it outright (`ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED`) unless each host allowlists the package. The release `package.json` has no scripts at all, so there's nothing for pnpm 10 to block, and its `files` keep installs to `dist/`, the licence, this README and the changelog.

**To release:**

1. On a branch, set `version` in `packages/cherami/package.json`, rename `## [Unreleased]` in CHANGELOG.md to `## [X.Y.Z] - YYYY-MM-DD`, update the version in this README's quick start install line (the docs' install lines follow the package version), and merge that to main. The landing page reads the version from the package.
2. On an up-to-date main, run `pnpm release`. It refuses a dirty tree, any branch but main, a main that differs from origin, and a tag that already exists here or on origin. Then it runs `pnpm check` and the landing page build, builds the package (`pnpm build:package`, which empties `dist/` first and lists what it built in `dist/files.json`), refuses if `dist/` holds anything else or is missing a listed file, commits the build on a detached release commit, tags it `vX.Y.Z` with the notes, pushes the tag, and runs `gh release create` with the changelog section.

`pnpm release --no-publish` stops after the local tag and pushes nothing (delete it with `git tag -d vX.Y.Z`). `pnpm release notes vX.Y.Z` prints a version's notes.

**The workflow.** `.github/workflows/release.yml` runs on a pushed `v*.*.*` tag: it checks the tag is a release commit, runs the same checks on its source commit, rebuilds the package and compares it with the tagged `dist/`, and creates the GitHub release only if `pnpm release` hasn't already, so it never duplicates it. Like CI, it runs on a GitHub-hosted runner. `pnpm release` is still how a release happens; the workflow is an independent check of the pushed tag. `actionlint` validates both workflows.

**Indexing.** The site isn't indexed: set `INDEXABLE = true` in `apps/landing/src/lib/site.ts` when it should be.

## Data model

The SQLite schema, for D1 and libSQL (`packages/cherami/src/worker/d1/migrations/`). The Postgres schema (`packages/cherami/src/worker/postgres/migrations/`) has the same tables, with `BIGINT` ids and times and a boolean hidden flag:

- `users`: the host app's user id and display name. No email.
- `posts`: title, details, status (`open`, `planned`, `in_progress`, `done`, `declined`), a hidden flag, the author and timestamps. `vote_count` is kept in step with `votes` by triggers.
- `votes`: one per user per post.
- `sessions`: the SHA-256 of each session cookie, its user and expiry.
- `handoff_tokens`: each accepted token's `jti`, kept until the token would have expired.
- `rate_limits`: fixed-window counters per user (or hashed address) and window.
- `moderation_events`: each admin change to a post (new status, hidden, unhidden or edited), its admin and time. The old text isn't kept.

Hidden posts never appear publicly: every public query filters them out, and a hidden post's page is a 404.

## License

Cher Ami is free and open source under the GNU Affero General Public License v3 (`AGPL-3.0-only`), with one additional term under its section 7(b): every page a board serves keeps the "Powered by Cher Ami" notice, with its link. The full terms are in [LICENSE](LICENSE).

- You can run, change and self-host a board, including for a commercial product.
- The notice is in the board's footer on every page. You can restyle it through the theme contract or custom CSS on `data-ca="powered-by"`, but you can't hide, remove or obscure it, and no setting turns it off.
- If you change Cher Ami itself and people use your changed board over a network, the AGPL asks you to offer them the source of your changed version (its section 13).

So that the AGPL doesn't reach your own app, these parts are MIT instead: `cherami/host` (`packages/cherami/src/host/`, and `packages/cherami/src/config/location.ts`, which it uses), and in a release their build (`dist/lib/host.js`, `dist/lib/host.d.ts` and the chunks they import that are built from those files); every file `cherami init` writes into your folder (`src/worker.ts`, `wrangler.jsonc`, `.gitignore`, `cherami.config.ts`, `theme.css` and `logo.svg`); and the `theme.css` that `cherami theme` writes. Each of those files starts with `SPDX-License-Identifier: MIT`; every other TypeScript, JavaScript, CSS and Astro source file starts with `SPDX-License-Identifier: AGPL-3.0-only`.

Versions v0.1.0 to v0.4.0 were released under the MIT License and stay under it. The AGPL and the notice apply from v0.5.0.

Outside contributions need a signed contributor license agreement: see [CONTRIBUTING.md](CONTRIBUTING.md).
