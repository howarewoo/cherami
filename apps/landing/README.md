# Cher Ami site

Cher Ami's landing page (`/`) and docs (`/docs/`): one Astro site, prerendered to static files and served by the `landing` Worker. The docs use [Fumadocs with Astro](https://www.fumadocs.dev/docs/manual-installation/astro), with a static search index at `/docs/search-index.json`.

## Develop

From the repository root:

```sh
pnpm install && pnpm dev
```

`pnpm dev` starts this site with the board and the stand-in host, in one terminal with labelled output (see the root README):

- http://localhost:4321: this site, the landing page and docs
- http://localhost:5173: the board (`apps/app`)
- http://localhost:5174: the stand-in host app to sign in with (`examples/demo-host`)

To work on the site alone:

```sh
pnpm --filter cherami-landing dev       # Astro dev server, http://localhost:4321
pnpm --filter cherami-landing build     # astro build, then assemble the Worker in apps/landing/dist
pnpm --filter cherami-landing preview   # build, then run the assembled Worker: http://site.localhost:8787
```

The dev script passes `--ignore-lock`, which keeps `astro dev` in the foreground so Ctrl-C stops it. Without it, Astro 7 moves the server to the background when it detects an AI agent.

The Worker answers only its configured hosts, so open the preview at `http://site.localhost:8787` (browsers resolve `*.localhost` to your machine), not `localhost:8787`. `pnpm check` at the root lints, formats, typechecks and tests the site with the rest of the workspace.

## Topology

Cher Ami's own Cloudflare account has three Workers, one per app, each on its own `workers.dev` host:

| Worker     | App             | Host                                  | Serves                                                                                                                                                              |
| ---------- | --------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `landing`  | `apps/landing`  | https://landing.cher-ami.workers.dev  | The landing page and docs                                                                                                                                           |
| `app`      | `apps/app`      | https://app.cher-ami.workers.dev      | The demo board. Not deployed yet (see [the demo board](#the-demo-board-app))                                                                                        |
| `feedback` | `apps/feedback` | https://feedback.cher-ami.workers.dev | Cher Ami's own feedback board, on a release tag, with sign-in with GitHub. Deployed by GitHub Actions, not Workers Builds (see its [README](../feedback/README.md)) |

Each Wrangler config pins the account with `account_id`, so a deploy can't reach any other account.

The `landing` Worker answers only its own host, `SITE_ORIGIN`, and rejects any other host with 404. It runs before any asset lookup, because the assets binding matches paths, not hostnames (`worker/index.ts`). On its host it:

- maps `/` to `/site/index.html` and `/docs/` to `/site/docs/index.html`;
- redirects `/docs` and `/docs/index.html` to `/docs/` (308, keeping the query);
- answers missing pages with the 404 page (status 404) and missing files with a bare 404;
- rejects `/site`, `/app`, `/api` and escaping paths;
- allows only `GET` and `HEAD`;
- adds `X-Robots-Tag: noindex` to every response until indexing is turned on.

Search loads its static index from `/docs/search-index.json`.

`pnpm build` runs `astro build` (output in `out/site/`), then `scripts/assemble.ts`. That script copies the site into `dist/assets/site/` (leaving out any `_headers` or `_redirects`, because the Worker owns those) and writes the Worker's config, `dist/worker/wrangler.jsonc`: the name `landing`, the account, assets with `run_worker_first`, `html_handling: "none"` and `not_found_handling: "none"`, and `SITE_ORIGIN` as a var.

`origins.ts` is the one loader for `SITE_ORIGIN`. Astro (the canonical, `og:url` and `og:image` URLs), the assembly script and the Worker all read it there; nothing hard-codes a hostname.

## How it's built

- **Styling.** The site loads the package's real default theme (`cherami/theme.css`) and styles everything through `--ca-*` variables. Stylelint applies the board's token-only rule to `src/**/*.css`, so a raw colour or length fails `pnpm lint`. Fumadocs' UI variables (`--color-fd-*`) map onto the matching `--ca-*` roles in `src/styles/docs.css`.
- **The "your colours" demo** (`src/demo/`) is one React island. It renders real board rows with the package's own `cherami/board.css`. `build/board-themes.ts` scopes the package's theme contract and each invented brand's `theme.css` (`src/demo/themes/`) to `[data-board-theme]` at build time, so the switch changes the board's look without a reload. The brands are made up; never use a real company's look.
- **Theme variables reference.** `/docs/reference/theme-variables/` is generated from `packages/cherami/src/theme/contract.css`. Each property's description is the comment directly above it. The build fails if one is missing (`src/lib/theme-vars.ts`, tested in `test/`).
- **Indexing.** Off until the first release: every page has `<meta name="robots" content="noindex">`, the Worker adds `X-Robots-Tag: noindex`, and there's no sitemap. To turn indexing on, set `INDEXABLE = true` in `src/lib/site.ts`; it drives both.

## Deploy (Workers Builds)

Cloudflare Workers Builds builds and deploys `landing` and `app` from `woostack-labs/cherami`, in Cher Ami's account, with no deploy workflow in GitHub Actions and no deploy token in GitHub. (`feedback` is the exception: a GitHub Actions workflow deploys it after a maintainer approves, as [its README](../feedback/README.md) explains.) Each build runs from the repository root, so it installs the pnpm workspace from the root lockfile. pnpm's version comes from `packageManager` in the root `package.json`, and Node from the build image default.

To connect a Worker: in Cher Ami's account, open **Workers & Pages** > the Worker > **Settings** > **Build**, connect `woostack-labs/cherami`, and enter its settings below.

### `landing`

| Setting                      | Value                                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------- |
| Git repository               | `woostack-labs/cherami`                                                                     |
| Production branch            | `main`                                                                                      |
| Root directory               | `/` (the repository root, not `/apps/landing`)                                              |
| Build command                | `pnpm --filter cherami-landing build` (Astro, then the assembly)                            |
| Deploy command               | `pnpm --filter cherami-landing exec wrangler deploy --config dist/worker/wrangler.jsonc`    |
| Non-production branch builds | Off (see below)                                                                             |
| Build variable               | `SITE_ORIGIN` = `https://landing.cher-ami.workers.dev` (with `https://`, no trailing slash) |
| Build watch paths (optional) | include `apps/landing/*`, `packages/cherami/*`, `pnpm-lock.yaml`                            |

`SITE_ORIGIN` is a build variable (**Settings** > **Build** > **Variables and secrets**), not a runtime one: the build writes it into the generated config, and the deploy sets it on the Worker from there. Delete any `SITE_ORIGIN` under the Worker's runtime **Variables and Secrets**: each deploy replaces the Worker's vars with the generated config's.

The build output is `apps/landing/dist`: `dist/assets/` (site files) and `dist/worker/wrangler.jsonc` (the deploy config). No output setting is needed. The Worker has no bindings besides its assets. `SITE_ORIGIN` must match the host the Worker is reached on, or every request gets a 404. A Workers Builds build (`WORKERS_CI` set) fails when `SITE_ORIGIN` is missing; a local or GitHub CI build falls back to `http://site.localhost:8787`. The generated config's `name` (`landing`) must match the Worker's name in Workers Builds, or the build fails.

Preview URLs are off in the generated config. Each preview gets its own hostname, which the Worker would reject as unknown. If previews are wanted later, they need their own origin config, as woostack's guide describes.

To check the commands locally, from the repository root (`--dry-run` deploys nothing and needs no login):

```sh
pnpm install --frozen-lockfile
WORKERS_CI=1 SITE_ORIGIN=https://landing.cher-ami.workers.dev pnpm --filter cherami-landing build
pnpm --filter cherami-landing exec wrangler deploy --config dist/worker/wrangler.jsonc --dry-run
```

### The demo board (`app`)

The `app` Worker isn't deployed yet: its D1 database and R2 bucket don't exist, and `apps/app/wrangler.jsonc` still has a placeholder `database_id`. Until then, leave its Workers Builds disconnected (or let it fail). Deploying it needs, in order:

1. A D1 database `cherami` and an R2 bucket `cherami-images` in Cher Ami's account, with the database's id in `apps/app/wrangler.jsonc`.
2. A public sign-in host for the demo. The example config signs people in through a stand-in Lantern (`examples/demo-host`), which runs only on localhost.
3. The shared secret, `CHERAMI_SECRET`, as a secret on the `app` Worker and on that sign-in host.

Then these settings:

| Setting           | Value                                                                                                                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Production branch | `main`                                                                                                                                                                                      |
| Root directory    | `/` (the repository root)                                                                                                                                                                   |
| Build command     | `pnpm --filter cherami-app build`                                                                                                                                                           |
| Deploy command    | `pnpm --filter cherami-app exec wrangler d1 migrations apply DB --remote --config dist/app/wrangler.json && pnpm --filter cherami-app exec wrangler deploy --config dist/app/wrangler.json` |
| Build variables   | `BOARD_URL` = `https://app.cher-ami.workers.dev`, and `LANTERN_URL` = the sign-in host's origin                                                                                             |

The build bundles the example config (`examples/demo-host/cherami.config.ts`), which reads `BOARD_URL` and `LANTERN_URL` at build time. The deploy applies the library's migrations before the new version goes live.

### Hosts (open)

The site is at https://landing.cher-ami.workers.dev. A custom domain is still open: adding one means changing the `SITE_ORIGIN` build variable and attaching the domain to `landing`.
