# Cher Ami site

Cher Ami's landing page (`/`) and docs (`/docs/`): one Astro site, prerendered to static files and served by one Worker, `cherami-site` (its name from before this app moved to `apps/landing`), following woostack's single-Worker topology. The docs use [Fumadocs with Astro](https://www.fumadocs.dev/docs/manual-installation/astro), with a static search index at `/docs/search-index.json`.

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

One Worker serves Cher Ami's own hosts, and runs before any asset lookup because the assets binding matches paths, not hostnames (`worker/index.ts`):

| Host           | Config                  | Serves                                                                |
| -------------- | ----------------------- | --------------------------------------------------------------------- |
| Root host      | `SITE_ORIGIN`           | The landing page and docs, from the internal `/site/` asset namespace |
| App host       | `APP_ORIGIN` (optional) | Reserved for a later live demo board. Nothing is served there yet     |
| Any other host |                         | Rejected with 404                                                     |

On the root host the Worker:

- maps `/` to `/site/index.html` and `/docs/` to `/site/docs/index.html`;
- redirects `/docs` and `/docs/index.html` to `/docs/` (308, keeping the query);
- answers missing pages with the 404 page (status 404) and missing files with a bare 404;
- rejects `/site`, `/app`, `/api` and escaping paths;
- allows only `GET` and `HEAD`;
- adds `X-Robots-Tag: noindex` to every response until indexing is turned on.

Search loads its static index from `/docs/search-index.json` on the root host.

`pnpm build` runs `astro build` (output in `out/site/`), then `scripts/assemble.ts`. That script copies the site into `dist/assets/site/` (leaving out any `_headers` or `_redirects`, because the Worker owns those) and writes the Worker's config, `dist/worker/wrangler.jsonc`: assets with `run_worker_first`, `html_handling: "none"` and `not_found_handling: "none"`, and the origins as vars. A later app host would add `dist/assets/app/` in the same script.

`origins.ts` is the one loader for both origins. Astro, the assembly script and the Worker all read them there; nothing hard-codes a hostname.

## How it's built

- **Styling.** The site loads the package's real default theme (`cherami/theme.css`) and styles everything through `--ca-*` variables. Stylelint applies the board's token-only rule to `src/**/*.css`, so a raw colour or length fails `pnpm lint`. Fumadocs' UI variables (`--color-fd-*`) map onto the matching `--ca-*` roles in `src/styles/docs.css`.
- **The "your colours" demo** (`src/demo/`) is one React island. It renders real board rows with the package's own `cherami/board.css`. `build/board-themes.ts` scopes the package's theme contract and each invented brand's `theme.css` (`src/demo/themes/`) to `[data-board-theme]` at build time, so the switch changes the board's look without a reload. The brands are made up; never use a real company's look.
- **Theme variables reference.** `/docs/reference/theme-variables/` is generated from `packages/cherami/src/theme/contract.css`. Each property's description is the comment directly above it. The build fails if one is missing (`src/lib/theme-vars.ts`, tested in `test/`).
- **Indexing.** Off until the first release: every page has `<meta name="robots" content="noindex">`, the Worker adds `X-Robots-Tag: noindex`, and there's no sitemap. To turn indexing on, set `INDEXABLE = true` in `src/lib/site.ts`; it drives both.

## Deploy (Workers Builds)

Workers Builds builds and deploys the one Worker on every push to `main`. It runs from the repository root, so it installs the pnpm workspace from the root lockfile.

One-time setup in the Cloudflare dashboard:

1. Give the Cloudflare GitHub app access to `howarewoo/cherami`.
2. Go to **Workers & Pages** > **Create** > **Import a repository**, pick `howarewoo/cherami`, and use these settings. For an existing `cherami-site` Worker, use **Settings** > **Build** > **Connect** instead.

| Setting                      | Value                                                                                                                          |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Worker name                  | `cherami-site` (the `name` that `scripts/assemble.ts` writes)                                                                  |
| Production branch            | `main`                                                                                                                         |
| Root directory               | `/` (the repository root)                                                                                                      |
| Build command                | `pnpm --filter cherami-landing build` (Astro, then the assembly)                                                               |
| Deploy command               | `pnpm --filter cherami-landing exec wrangler deploy --config dist/worker/wrangler.jsonc`                                       |
| Non-production branch builds | Off for now (see below)                                                                                                        |
| Build variable               | `SITE_ORIGIN` = the root host's origin, for example `https://cherami-site.<account-subdomain>.workers.dev` (no trailing slash) |
| Build variable (later)       | `APP_ORIGIN`, only once an app host exists                                                                                     |
| Build watch paths (optional) | include `apps/landing/*`, `packages/cherami/*`, `pnpm-lock.yaml`                                                               |

The build output is `apps/landing/dist`: `dist/assets/` (site files) and `dist/worker/wrangler.jsonc` (the deploy config). No output setting is needed. The Worker has no bindings besides its assets: no D1 until there's an app host. pnpm's version comes from `packageManager` in the root `package.json`, and Node from the build image default (24). `SITE_ORIGIN` must match the hostname the Worker is reached on, or every request gets a 404.

Preview URLs are off in the generated config. Each preview gets its own hostname, which the Worker would reject as unknown. If previews are wanted later, they need their own origin config, as woostack's guide describes.

Before connecting, check locally with `pnpm --filter cherami-landing preview` and `pnpm --filter cherami-landing exec wrangler deploy --config dist/worker/wrangler.jsonc --dry-run`.

### Production hostnames (open)

`workers.dev` gives the Worker one hostname, which serves as the root host now. The app host needs a second hostname, so it waits for a decision:

- **A custom domain with two hostnames on this Worker** (for example `cherami.dev` and `demo.cherami.dev`). This is the guide's topology: set `SITE_ORIGIN` and `APP_ORIGIN`, then attach both as Custom Domains.
- **A custom domain for the root host only**, keeping the app host unset until a live demo is wanted.
- **`workers.dev` only**: the root host as today, with no app host. A second `workers.dev` hostname would mean a second Worker, which leaves the single-Worker topology.
