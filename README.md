# Cher Ami

A self-hosted feedback board. Each project deploys its own board, usually at `feedback.<domain>`, as one Cloudflare Worker with one D1 database. Anyone can read the board. People already signed in to the host app arrive signed in, with no second login, and can post suggestions and vote; the board has no accounts of its own. Admin moderation (#3) comes next.

It has the public board (Top or New, filtered by status, which doubles as the roadmap), the post page, posting and voting through a sign-in handoff from the host app, and a theme contract that lets a host restyle everything from its own design system.

## Quick start

Add a board to your project as its own Worker, usually in `apps/feedback`. You need Node 22.18 or later, pnpm 10, and a Cloudflare account for deploying. The example host here is Lantern; use your own names.

### 1. Install

```sh
mkdir -p apps/feedback && cd apps/feedback
pnpm init
pnpm add github:howarewoo/cherami#v0.1.0
pnpm add -D wrangler
```

Each release is a git tag; there's no npm package. While the repository is private, pnpm fetches it with your existing GitHub access (git over HTTPS with your saved credentials, or SSH). The package runs no install scripts, so pnpm 10 needs no approval for it; only Wrangler's own `esbuild` and `workerd` ask (`pnpm approve-builds`).

### 2. Create `apps/feedback`

```
apps/feedback/
  cherami.config.ts   the board's settings and brand
  theme.css           your theme (--ca-* properties)
  logo.svg            and any other brand files
  src/worker.ts       the Worker
  wrangler.jsonc      Cloudflare config
```

`src/worker.ts`:

```ts
import { createWorker } from "cherami";
import config from "../cherami.config";

export default createWorker(config);
```

`wrangler.jsonc`:

```jsonc
{
  "name": "lantern-feedback",
  "main": "src/worker.ts",
  "compatibility_date": "2026-12-01",
  // Copies the prebuilt UI and your brand files into dist/client before every dev and deploy.
  "build": { "command": "cherami build" },
  "assets": {
    "directory": "dist/client",
    "binding": "ASSETS",
    "not_found_handling": "single-page-application",
    "run_worker_first": ["/*", "!/assets/*", "!/brand/*"],
  },
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "lantern-feedback",
      "database_id": "<from wrangler d1 create>",
      "migrations_dir": "node_modules/cherami/dist/migrations",
    },
  ],
  "routes": [{ "pattern": "feedback.lantern.example", "custom_domain": true }],
}
```

Add `dist/` and `.wrangler/` to `.gitignore`.

### 3. Set the config and theme

`cherami.config.ts` is described in [Configure a board](#configure-a-board); `origin` is the board's own URL and `host` connects sign-in:

```ts
import { defineConfig } from "cherami/config";

export default defineConfig({
  origin: "https://feedback.lantern.example",
  name: "Lantern",
  label: "Feedback",
  logo: { src: "./logo.svg", alt: "" },
  backLink: { label: "Back to Lantern", href: "https://lantern.example" },
  theme: "./theme.css",
  host: {
    jwksUrl: "https://lantern.example/.well-known/jwks.json",
    issuer: "https://lantern.example",
    signInUrl: "https://lantern.example/feedback/sign-in?return_to={returnTo}",
    adminUserIds: ["user_123"], // who may moderate: host user IDs (the token's sub)
  },
});
```

`host.adminUserIds` lists the people who may moderate the board: their host user IDs, the same `sub` the host puts in its sign-in tokens. Signed in, they get a More (⋯) menu on each post to set its status, edit its title and details, and hide or unhide it, plus a Hidden filter. There are no separate admin accounts; see [Moderation](#moderation).

Write `theme.css` by hand ([docs/theming.md](docs/theming.md)), or generate it from your design tokens:

```sh
pnpm exec cherami theme ../../packages/tokens/tokens.json --map theme.map.json --out theme.css
```

### 4. Create the D1 database and apply the migrations

```sh
pnpm exec wrangler d1 create lantern-feedback        # put its database_id in wrangler.jsonc
pnpm exec wrangler d1 migrations apply DB --local    # for wrangler dev
pnpm exec wrangler d1 migrations apply DB --remote   # for the deployed board
```

The migrations come with the package, so after an upgrade apply them again before deploying.

### 5. Add the route, run and deploy

The `routes` entry above serves the board on its own hostname as a Custom Domain; it must match `origin`. Then:

```sh
pnpm exec wrangler dev      # http://localhost:8787; set origin to it while you try it locally
pnpm exec wrangler deploy
```

### 6. Mint tokens in the host

The host app's server signs its users in to the board with `cherami/host`, in Workers or Node. Create one signing key pair (for example `generateKeyPair("ES256", { extractable: true })` from jose, exported with `exportJWK`), keep the private JWK in a secret and publish the public half:

```ts
import { handoffRedirect, jwksResponse, publicJwks } from "cherami/host";

const key = { privateKey: JSON.parse(env.FEEDBACK_SIGNING_KEY), kid: "feedback-1", alg: "ES256" };

// GET /.well-known/jwks.json (host.jwksUrl)
const jwks = await publicJwks([{ key: key.privateKey, kid: key.kid, alg: key.alg }]);
return jwksResponse(jwks);

// GET /feedback/sign-in?return_to=… (host.signInUrl), once the user is signed in to your app
const location = await handoffRedirect({
  returnTo: url.searchParams.get("return_to"),
  boardOrigin: "https://feedback.lantern.example", // the board's origin
  issuer: "https://lantern.example", // host.issuer
  user: { id: user.id, name: user.displayName },
  key,
});
if (!location) return new Response("Not a sign-in from the feedback board", { status: 400 });
return Response.redirect(location, 303);
```

`handoffRedirect` checks that `return_to` is on exactly the board's origin and carries the board's sign-in state, then mints a token by [the rules below](#sign-in-through-the-host-app) and returns the board URL with the token in its fragment. It returns null for anything else; then redirect nowhere. `checkReturnTo` and `mintHandoffToken` are the two halves, for hosts that need them separately.

### Upgrade

```sh
pnpm add github:howarewoo/cherami#v0.2.0
pnpm exec wrangler d1 migrations apply DB --remote
pnpm exec wrangler deploy
```

See [CHANGELOG.md](CHANGELOG.md) for what changed.

## Develop

Requirements: Node 22 or later and pnpm 10.

```sh
pnpm install
pnpm --filter cherami db:migrate   # create the local D1 database
pnpm --filter cherami db:seed      # add sample posts, including one hidden post
pnpm dev                           # http://localhost:5173
pnpm dev:host                      # in a second terminal: a stand-in Lantern app to sign in with
```

`pnpm dev` runs Vite with the Cloudflare plugin, so the Worker, the API and the web app run together against the local D1 database in `packages/cherami/.wrangler/`. To run the built Worker with Wrangler instead:

```sh
pnpm --filter cherami preview      # vite build, then wrangler dev
```

`pnpm dev:host` (`examples/demo-host/dev-host.mjs`) plays the host app on http://localhost:5174: it publishes a signing key, lets you pick who to sign in as, and sends you back to the board with a handoff token.

The board is built with the example host config in `examples/demo-host/`. Point `CHERAMI_CONFIG` at another `cherami.config.ts` to build with it.

To build the installable package (`dist/` at the repository root: the prebuilt UI, the JavaScript and types, the theme contract and the migrations), run `pnpm build:package`. Releases do this for you; see [Releasing](#releasing).

## Check

```sh
pnpm lint          # Oxlint, plus Stylelint's token-only rule for component CSS
pnpm format:check  # Oxfmt (pnpm format writes)
pnpm typecheck     # TypeScript
pnpm test          # Vitest: Worker and D1 (in workerd), web app, theme contract
pnpm check         # all of the above
```

CI runs the same checks. For now the workflow only runs when started by hand (see `.github/workflows/ci.yml`); local checks are the gate.

## Layout

```
packages/cherami/
  src/worker/      Hono API and the app shell (one Worker)
    board.ts       the one config loader: a request's board settings, adapters and bindings
    database.ts    the database adapter interface
    d1/            the built-in D1 database adapter and its SQL migrations
    auth.ts        the auth adapter interface
    handoff.ts     the built-in auth adapter: the host's signed token (jwks.ts caches its keys)
    identity.ts    the one place for request identity and permission checks (getViewer, can)
    session.ts     the session cookie; rate-limit.ts per-user limits
  src/web/         React app (Base UI primitives, plain CSS)
  src/theme/       theme contract: every --ca-* property with its default
  src/config/      brand config types, defaults and resolution
  src/host/        cherami/host: the host's token, return URL check and JWKS helpers
  src/cli/         the cherami command: build (UI plus brand files) and theme (design tokens)
  src/index.ts     the package entry: createWorker, the adapters and their defaults
  build/           Vite plugin that reads cherami.config.ts at build time
  seed/            local sample data
examples/demo-host/  example host: config, theme.css, custom.css, logo, favicon, dev-host.mjs, tokens/
scripts/release.ts   pnpm release
apps/site/           the project's landing page and docs (Astro, Fumadocs); see apps/site/README.md
docs/theming.md      theme contract, brand config and data attributes
```

## Configure a board

A host writes `cherami.config.ts`:

```ts
import { defineConfig } from "cherami/config";

export default defineConfig({
  origin: "https://feedback.example.com",
  name: "Example",
  label: "Feedback",
  logo: { src: "./logo.svg", srcDark: "./logo-dark.svg", alt: "" },
  favicon: "./favicon.svg",
  backLink: { label: "Back to Example", href: "https://example.com" },
  theme: "./theme.css", // sets any --ca-* properties
  customCss: "./custom.css", // optional, loaded last
  files: ["./fonts/example-sans.woff2"], // optional: fonts and other files the theme loads
  colorScheme: "system", // or "light" / "dark"
  poweredBy: true, // the footer credit
  labels: { statuses: { done: "Shipped" } },
  // Sign-in through the host app (leave it out for a read-only board):
  host: {
    jwksUrl: "https://example.com/.well-known/jwks.json",
    issuer: "https://example.com", // recommended
    algorithms: ["RS256", "ES256"], // the default; public-key algorithms only
    signInUrl: "https://example.com/sign-in?next={returnTo}",
    adminUserIds: ["user_123"], // host user IDs that may moderate the board
  },
});
```

Every visible string can be changed through `labels`; see `packages/cherami/src/config/defaults.ts` for the full list. Local paths are relative to the config file. The logo, favicon, theme, custom CSS and `files` are served from `/brand/` under their file names, so a theme loads a font listed in `files` with `url("./example-sans.woff2")`.

The theme contract, the light and dark rules and the stable `data-ca` attributes are documented in [docs/theming.md](docs/theming.md).

## Sign in through the host app

The host app signs people in; the board trusts a short-lived token from the host's server.

1. A visitor who tries to vote or post sees "Sign in with <app>". The board stores a one-time random state in the tab and opens `host.signInUrl`, with `{returnTo}` replaced by the encoded board URL to come back to: always on the board's `origin`, with the state in a `cherami_state` query parameter. A vote they tried is remembered and applied when they come back.
2. The host signs them in if needed. Then, on its server, it **must**:
   1. Parse `returnTo` and check that its origin (scheme, host and port) is exactly the board's `origin`. If it isn't, stop: never mint a token or redirect anywhere else. A string-prefix check isn't enough (`https://feedback.example.com.evil.example` starts with `https://feedback.example.com`). Without this check, anyone could send a signed-in user to the sign-in URL with their own return address and collect a valid token.
   2. Read `cherami_state` from `returnTo` and sign it into the token as the `nonce` claim. If it's missing, stop.
   3. Mint the token below and redirect to `<returnTo>#token=<jwt>`. The token is in the URL fragment, so it never reaches the board's server logs.
3. The page removes the token and the state from the address bar. It exchanges the token with `POST /api/session` only if the state matches a sign-in this tab started in the last 10 minutes, and the server checks that the token's `nonce` is that state. A token nobody in this tab asked for is dropped, so a link can't sign someone in as somebody else. The board then sets a session cookie.

The token is a JWT signed with a key published at `host.jwksUrl`, with a `kid` header and these claims:

| Claim   | Value                                                      |
| ------- | ---------------------------------------------------------- |
| `sub`   | The host's user ID (up to 255 characters)                  |
| `name`  | The display name shown on posts (trimmed to 80 characters) |
| `aud`   | The board's `origin`                                       |
| `iss`   | `host.issuer`, when set                                    |
| `iat`   | Issued at                                                  |
| `exp`   | At most 2 minutes after `iat`                              |
| `jti`   | A unique ID; each token is accepted once                   |
| `nonce` | The `cherami_state` from `returnTo`                        |

Any other claim, such as an email, is ignored and never stored. An expired, reused, wrong-audience, wrong-state or badly signed token gets "Please sign in again". The host's keys are cached for their `max-age` (5 to 60 minutes; 10 by default) and refetched once for an unknown `kid`, so keys can rotate; if the host can't be reached, reading still works and sign-in says to try again. `cherami/host` mints these tokens and checks `returnTo` (see [Quick start](#6-mint-tokens-in-the-host)).

The session cookie is `__Host-cherami_session`: HttpOnly, Secure, SameSite=Lax, 30 days, renewed while in use. D1 stores only its SHA-256. Every write must carry the board's own `Origin`. Browsers accept Secure cookies on `http://localhost` (Chrome and Firefox; Safari may not), so local sign-in works there.

Limits: titles 1 to 120 characters, details up to 5,000. Each user can post 5 times in 10 minutes and 20 times a day, and change votes 60 times a minute; each address can exchange 20 tokens a minute. A refused request gets 429 with `Retry-After` and doesn't count against the longer windows. Expired counters, sessions and token IDs are pruned after every write.

API: `GET`, `POST` and `DELETE /api/session`; `POST /api/posts` (a new post goes live at once with its author's vote); `PUT` and `DELETE /api/posts/:id/vote` (idempotent). Lists and the post page include `voted` for a signed-in viewer.

## Moderation

Admins are signed-in users whose host user ID the auth adapter's `isAdmin` accepts; the built-in adapter checks `host.adminUserIds`. There are no separate admin accounts. Every admin route asks `can(viewer, "admin")` on the server: a visitor gets 401 and a signed-in non-admin 403.

- `PATCH /api/posts/:id` with any of `status` (one of the five), `hidden` (true or false), `title` and `details` (the posting limits) changes the post and records each real change with who made it and when, in one transaction. It answers the admin view of the post.
- `GET /api/posts?hidden=true` lists hidden posts, with the usual sort and cursor.
- For admins, lists also carry `hidden` and the latest status and visibility change on each post, and `counts.hidden`; the post page also returns hidden posts, with their full history.

A hidden post drops out of every public list, status filter, count and Top order, its page is a 404 and it can't be voted on. Its votes are kept, so unhiding brings it back with the same count.

## Adapters

Storage and sign-in sit behind two small interfaces, so a host can bring its own later. The first release ships one of each.

- **Database adapter** (`src/worker/database.ts`): every read and write the board makes, from listing posts to sessions and rate-limit counters. Routes and the web app never touch D1 directly. The built-in adapter is D1 (`src/worker/d1/`), which owns its SQL migrations. Any adapter must pass the shared contract suite in `packages/cherami/test/worker/database-contract.ts`, which the D1 adapter runs in `d1-database.test.ts`.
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

The package exports both interfaces (`Database`, `AuthAdapter`), the built-in adapters (`d1Database`, `jwtAuth`) and the errors they throw. A host tests its own database adapter with the shared contract suite in Vitest:

```ts
import { databaseContract } from "cherami/testing";

databaseContract("my adapter", async () => ({
  db: await freshEmptyDatabase(),
  hidePost: async (id) => markHidden(id), // moderation isn't in the interface yet
}));
```

Only the D1 adapter ships for now; its migrations are in `node_modules/cherami/dist/migrations`.

## Releasing

Versions follow semver. Each release is a `vX.Y.Z` tag, a section in [CHANGELOG.md](CHANGELOG.md) and a GitHub release with that section as its notes. There's no npm package.

**What a tag holds.** A git install gets the repository's files, not a build. So a release tag points at a release commit: the released main commit plus the built package in `dist/` (the prebuilt UI, the JavaScript and types, the theme contract and the migrations) and a `package.json` for installing it. Main never holds build output. The alternative, building in a `prepare` script, would make every host install the whole workspace's build tools, and pnpm 10 refuses it outright (`ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED`) unless each host allowlists the package. The release `package.json` has no scripts at all, so there's nothing for pnpm 10 to block, and its `files` keep installs to `dist/`, the licence, this README and the changelog.

**To release:**

1. On a branch, set `version` in `packages/cherami/package.json`, rename `## [Unreleased]` in CHANGELOG.md to `## [X.Y.Z] - YYYY-MM-DD`, update the version in the quick start's install line, and merge that to main. The landing page reads the version from the package.
2. On an up-to-date main, run `pnpm release`. It refuses a dirty tree, any branch but main, a main that differs from origin, and a tag that already exists here or on origin. Then it runs `pnpm check` and the site build, builds the package (`pnpm build:package`, which empties `dist/` first and lists what it built in `dist/files.json`), refuses if `dist/` holds anything else or is missing a listed file, commits the build on a detached release commit, tags it `vX.Y.Z` with the notes, pushes the tag, and runs `gh release create` with the changelog section.

`pnpm release --no-publish` stops after the local tag and pushes nothing (delete it with `git tag -d vX.Y.Z`). `pnpm release notes vX.Y.Z` prints a version's notes.

**The workflow.** `.github/workflows/release.yml` runs on a pushed `v*.*.*` tag: it checks the tag is a release commit, runs the same checks on its source commit, rebuilds the package and compares it with the tagged `dist/`, and creates the GitHub release if `pnpm release` hasn't already. Like CI, it runs on the self-hosted `cherami-ci` runner, which doesn't exist yet, so for now `pnpm release` is how a release happens. `actionlint` validates both workflows (`.github/actionlint.yaml` names the runner label).

**Before the first release:**

- The repository is private: hosts need GitHub access to install, and the site's Source and Releases links 404 until it's public.
- No `v0.1.0` tag exists yet, so the install line in the quick start and on the landing page works once the first release is cut.
- The site isn't indexed: set `INDEXABLE = true` in `apps/site/src/lib/site.ts` when it should be.

## Data model

The D1 schema (`packages/cherami/src/worker/d1/migrations/`):

- `users`: the host app's user id and display name. No email.
- `posts`: title, details, status (`open`, `planned`, `in_progress`, `done`, `declined`), a hidden flag, the author and timestamps. `vote_count` is kept in step with `votes` by triggers.
- `votes`: one per user per post.
- `sessions`: the SHA-256 of each session cookie, its user and expiry.
- `handoff_tokens`: each accepted token's `jti`, kept until the token would have expired.
- `rate_limits`: fixed-window counters per user (or hashed address) and window.
- `moderation_events`: each admin change to a post (new status, hidden, unhidden or edited), its admin and time. The old text isn't kept.

Hidden posts never appear publicly: every public query filters them out, and a hidden post's page is a 404.
