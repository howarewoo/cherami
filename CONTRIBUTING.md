# Contributing to Cher Ami

Thanks for helping. Ideas and requests go to [the feedback board](https://feedback.cher-ami.workers.dev), where others can vote for them. Bug reports go to [GitHub issues](https://github.com/woostack-labs/cherami/issues). This page covers code and docs changes.

## Before your first pull request: the CLA

Cher Ami is under the GNU AGPL v3 with an additional attribution term (see [LICENSE](LICENSE)). Outside contributions need a signed [contributor license agreement](CLA.md) first. It lets the project keep offering Cher Ami under other licenses later, such as a commercial license, or relicense it, while you keep the copyright in what you wrote.

When you open your first pull request, a check asks you to sign by posting a comment on it. A pull request isn't merged until it passes. Your signature covers all your later contributions too.

## Set up and check

You need Node 22.18 or later and pnpm 10.

```sh
pnpm install && pnpm dev   # the board, a stand-in host app and the docs site
pnpm check                 # lint, format, types and tests: run it before you push
```

The README's [Develop](README.md#develop) and [Check](README.md#check) sections explain what each runs, and what CI runs on a pull request.

## Make a change

- Keep a pull request to one change, and add or update the tests that prove it.
- Title it as a [Conventional Commit](https://www.conventionalcommits.org/), such as `fix(board): keep the filter after a vote`, and note user-facing changes under `[Unreleased]` in [CHANGELOG.md](CHANGELOG.md).
- Component CSS uses only the theme contract's `--ca-*` properties; Stylelint enforces it.
- Start each new source file with its SPDX header. Most files are AGPL:

  ```ts
  // SPDX-License-Identifier: AGPL-3.0-only
  // See LICENSE for the additional term under section 7(b).
  ```

  These are MIT instead (`// SPDX-License-Identifier: MIT`), so the AGPL doesn't reach a host's own app, as LICENSE lists them:

  - `packages/cherami/src/host/`, the `cherami/host` entry a host app's server imports;
  - `packages/cherami/src/config/location.ts`, which `cherami/host` uses;
  - in a release, the build of those files: `dist/lib/host.js`, `dist/lib/host.d.ts` and the chunks they import that are built from those files;
  - every file `cherami init` writes into a host's folder (`src/worker.ts`, `wrangler.jsonc`, `.gitignore`, `cherami.config.ts`, `theme.css` and `logo.svg`), and the `theme.css` that `cherami theme` writes. Their templates in `src/cli/init.ts` and `src/cli/theme.ts` write the MIT header into each file; the templates' source files themselves are AGPL.

- Keep the "Powered by Cher Ami" notice on every page. The license requires it, and tests check it.
