# Cher Ami

A self-hosted feedback board. Each project deploys its own board, usually at `feedback.<domain>`, as one Cloudflare Worker with one D1 database. Anyone can read the board; sign-in, posting and voting come next (#2), then admin moderation (#3) and packaged releases (#4).

This release is the read-only foundation: the public board (Top or New, filtered by status, which doubles as the roadmap), the post page, the D1 schema, and a theme contract that lets a host restyle everything from its own design system.

## Develop

Requirements: Node 22 or later and pnpm 10.

```sh
pnpm install
pnpm --filter cherami db:migrate   # create the local D1 database
pnpm --filter cherami db:seed      # add sample posts, including one hidden post
pnpm dev                           # http://localhost:5173
```

`pnpm dev` runs Vite with the Cloudflare plugin, so the Worker, the API and the web app run together against the local D1 database in `packages/cherami/.wrangler/`. To run the built Worker with Wrangler instead:

```sh
pnpm --filter cherami preview      # vite build, then wrangler dev
```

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
    board.ts       the one config loader: a request's board settings and bindings
    identity.ts    the one place for request identity and permission checks
  src/web/         React app (Base UI primitives, plain CSS)
  src/theme/       theme contract: every --ca-* property with its default
  src/config/      brand config types, defaults and resolution
  build/           Vite plugin that reads cherami.config.ts at build time
  migrations/      D1 schema
  seed/            local sample data
examples/demo-host/  example host: config, theme.css, custom.css, logo, favicon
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
});
```

Every visible string can be changed through `labels`; see `packages/cherami/src/config/defaults.ts` for the full list. How a host installs the package and where its files live is settled in #4.

The theme contract, the light and dark rules and the stable `data-ca` attributes are documented in [docs/theming.md](docs/theming.md).

## Data model

- `users`: the host app's user id and display name. No email.
- `posts`: title, details, status (`open`, `planned`, `in_progress`, `done`, `declined`), a hidden flag, the author and timestamps. `vote_count` is kept in step with `votes` by triggers.
- `votes`: one per user per post.

Hidden posts never appear: every public query filters them out, and a hidden post's page is a 404.
