# Changelog

All notable changes to Cher Ami. Versions follow [Semantic Versioning](https://semver.org/); each release is a `vX.Y.Z` tag that hosts install with `pnpm add github:howarewoo/cherami#vX.Y.Z`. To release, rename `Unreleased` to the version and date (`## [0.1.0] - 2027-01-15`), merge that to main, and run `pnpm release` (see the README).

## [0.1.0] - 2026-12-07

The first release.

### Added

- The public board: Top and New, a status filter that doubles as the roadmap, and a page for each post.
- Sign-in through the host app with a short-lived signed token, then posting and voting.
- `createWorker`, the board Worker factory: it takes the host's `cherami.config.ts` and serves the prebuilt UI.
- D1 migrations that hosts apply with Wrangler, from `node_modules/cherami/dist/migrations`.
- The database and auth adapter interfaces, the built-in D1 and signed-token adapters, and the database adapter contract suite (`cherami/testing`).
- `cherami/host`, for the host's server: checks the board's return URL, mints the handoff token and serves the JWKS. Works in Workers and Node.
- The `cherami` command: `cherami build` assembles the UI and brand files for Wrangler, and `cherami theme` turns W3C Design Tokens into `theme.css`.
- The theme contract (`--ca-*` custom properties), including motion durations per part and the sort control's shape, and the brand config, including `files` for a host's fonts.

### Fixed

- `publicJwks` now publishes only the public members of RSA, EC and OKP keys and refuses any other key type, such as ML-DSA (`AKP`), whose private `priv` member it used to publish. It also drops `key_ops` and `ext`: a private key exported with WebCrypto carries `key_ops: ["sign"]`, so the board refused to verify with it and sign-in failed. Hosts no longer need to remove `key_ops` themselves.
