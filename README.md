# Cher Ami

A self-hosted feedback board. Each project deploys its own board, usually at `feedback.<domain>`, as one Cloudflare Worker with one D1 database. Anyone can read the board. People already signed in to the host app arrive signed in, with no second login, and can post suggestions and vote; the board has no accounts of its own. Admin moderation (#3) and packaged releases (#4) come next.

It has the public board (Top or New, filtered by status, which doubles as the roadmap), the post page, posting and voting through a sign-in handoff from the host app, and a theme contract that lets a host restyle everything from its own design system.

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
  build/           Vite plugin that reads cherami.config.ts at build time
  seed/            local sample data
examples/demo-host/  example host: config, theme.css, custom.css, logo, favicon, dev-host.mjs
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
  colorScheme: "system", // or "light" / "dark"
  poweredBy: true, // the footer credit
  labels: { statuses: { done: "Shipped" } },
  // Sign-in through the host app (leave it out for a read-only board):
  host: {
    jwksUrl: "https://example.com/.well-known/jwks.json",
    issuer: "https://example.com", // recommended
    algorithms: ["RS256", "ES256"], // the default; public-key algorithms only
    signInUrl: "https://example.com/sign-in?next={returnTo}",
    adminUserIds: ["user_123"], // host user IDs that may use admin actions (#3)
  },
});
```

Every visible string can be changed through `labels`; see `packages/cherami/src/config/defaults.ts` for the full list. How a host installs the package and where its files live is settled in #4.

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

Any other claim, such as an email, is ignored and never stored. An expired, reused, wrong-audience, wrong-state or badly signed token gets "Please sign in again". The host's keys are cached for their `max-age` (5 to 60 minutes; 10 by default) and refetched once for an unknown `kid`, so keys can rotate; if the host can't be reached, reading still works and sign-in says to try again. The `cherami/host` helper package (next issue) will mint these tokens.

The session cookie is `__Host-cherami_session`: HttpOnly, Secure, SameSite=Lax, 30 days, renewed while in use. D1 stores only its SHA-256. Every write must carry the board's own `Origin`. Browsers accept Secure cookies on `http://localhost` (Chrome and Firefox; Safari may not), so local sign-in works there.

Limits: titles 1 to 120 characters, details up to 5,000. Each user can post 5 times in 10 minutes and 20 times a day, and change votes 60 times a minute; each address can exchange 20 tokens a minute. A refused request gets 429 with `Retry-After` and doesn't count against the longer windows. Expired counters, sessions and token IDs are pruned after every write.

API: `GET`, `POST` and `DELETE /api/session`; `POST /api/posts` (a new post goes live at once with its author's vote); `PUT` and `DELETE /api/posts/:id/vote` (idempotent). Lists and the post page include `voted` for a signed-in viewer.

## Adapters

Storage and sign-in sit behind two small interfaces, so a host can bring its own later. The first release ships one of each.

- **Database adapter** (`src/worker/database.ts`): every read and write the board makes, from listing posts to sessions and rate-limit counters. Routes and the web app never touch D1 directly. The built-in adapter is D1 (`src/worker/d1/`), which owns its SQL migrations. Any adapter must pass the shared contract suite in `packages/cherami/test/worker/database-contract.ts`, which the D1 adapter runs in `d1-database.test.ts`.
- **Auth adapter** (`src/worker/auth.ts`): `verifyHandoff(credential, now)` turns the host's handoff into a verified user (host user ID and display name, plus a single-use token ID, its expiry, and the sign-in state the host signed in), and `isAdmin(user)` answers the admin question that `can()` asks. The built-in adapter is the signed-token handoff below (`jwtAuth` in `src/worker/handoff.ts`), used whenever the config has `host`. To write another, throw `InvalidHandoff` for a credential that is expired, forged or malformed, and `SignInUnavailable` when it can't be checked right now. The board handles everything after that: single use, the user record, the session and the cookie.

Both are passed to the one config loader: `createApp({ database: (env, config) => …, auth: (env, config) => … })` in `src/worker/app.ts` hands them to `loadBoard`. How a host's Worker imports this is settled with packaging (#4).

## Data model

The D1 schema (`packages/cherami/src/worker/d1/migrations/`):

- `users`: the host app's user id and display name. No email.
- `posts`: title, details, status (`open`, `planned`, `in_progress`, `done`, `declined`), a hidden flag, the author and timestamps. `vote_count` is kept in step with `votes` by triggers.
- `votes`: one per user per post.
- `sessions`: the SHA-256 of each session cookie, its user and expiry.
- `handoff_tokens`: each accepted token's `jti`, kept until the token would have expired.
- `rate_limits`: fixed-window counters per user (or hashed address) and window.

Hidden posts never appear: every public query filters them out, and a hidden post's page is a 404.
