# Cher Ami site

Cher Ami's landing page (`/`) and docs (`/docs/`): one Astro site, prerendered to static files and served from Workers Static Assets as the `cherami-site` Worker. The docs use [Fumadocs with Astro](https://www.fumadocs.dev/docs/manual-installation/astro), with a static search index at `/docs/search-index.json`.

## Develop

From the repository root, after `pnpm install`:

```sh
pnpm --filter cherami-site dev       # http://localhost:4321
pnpm --filter cherami-site build     # static site in apps/site/dist
pnpm --filter cherami-site preview   # build, then serve dist with wrangler dev (http://localhost:8787)
```

`pnpm check` at the root lints, formats, typechecks and tests the site with the rest of the workspace.

## How it's built

- **Styling.** The site loads the package's real default theme (`cherami/theme.css`) and styles everything through `--ca-*` variables. Stylelint applies the board's token-only rule to `src/**/*.css`, so a raw colour or length fails `pnpm lint`. Fumadocs' UI variables (`--color-fd-*`) map onto the matching `--ca-*` roles in `src/styles/docs.css`.
- **The "your colours" demo** (`src/demo/`) is one React island. It renders real board rows with the package's own `cherami/board.css`. `build/board-themes.ts` scopes the package's theme contract and each invented brand's `theme.css` (`src/demo/themes/`) to `[data-board-theme]` at build time, so the switch changes the board's look without a reload. The brands are made up; never use a real company's look.
- **Theme variables reference.** `/docs/reference/theme-variables/` is generated from `packages/cherami/src/theme/contract.css`. Each property's description is the comment directly above it. The build fails if one is missing (`src/lib/theme-vars.ts`, tested in `test/`).
- **Indexing.** Off until the first release: every page sends `<meta name="robots" content="noindex">`, the build writes a `_headers` file adding `X-Robots-Tag: noindex`, and there's no sitemap. To turn indexing on, set `INDEXABLE = true` in `src/lib/site.ts`.
- **Origin.** `SITE_ORIGIN` (Astro's `site`) sets canonical and social image URLs. It defaults to `http://localhost:8787` for local builds. Moving to a custom domain later means changing this build variable and adding the domain to the Worker.

## Deploy (Workers Builds)

Workers Builds deploys the site on every push to `main` and builds a preview for other branches. It runs from the repository root, so it installs the pnpm workspace from the root lockfile.

One-time setup in the Cloudflare dashboard:

1. Give the Cloudflare GitHub app access to `howarewoo/cherami`.
2. **Workers & Pages** > **Create** > **Import a repository**, pick `howarewoo/cherami`, and use these settings (for an existing `cherami-site` Worker: **Settings** > **Build** > **Connect**):

| Setting                                 | Value                                                                                                                        |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Worker name                             | `cherami-site` (must match `name` in `apps/site/wrangler.jsonc`)                                                             |
| Production branch                       | `main`                                                                                                                       |
| Root directory                          | `/` (the repository root)                                                                                                    |
| Build command                           | `pnpm --filter cherami-site build`                                                                                           |
| Deploy command                          | `pnpm --filter cherami-site exec wrangler deploy`                                                                            |
| Preview (non-production branch) command | `pnpm --filter cherami-site exec wrangler preview`                                                                           |
| Build variable                          | `SITE_ORIGIN` = the Worker's address, for example `https://cherami-site.<account-subdomain>.workers.dev` (no trailing slash) |
| Build watch paths (optional)            | include `apps/site/*`, `packages/cherami/*`, `pnpm-lock.yaml`                                                                |

The build output is `apps/site/dist`; `wrangler.jsonc` points the static assets there, so no output setting is needed. pnpm's version comes from `packageManager` in the root `package.json`, and Node from the build image default (24).

Before connecting, check locally with `pnpm --filter cherami-site preview` and `pnpm --filter cherami-site exec wrangler deploy --dry-run`.
