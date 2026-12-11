# Changelog

All notable changes to Cher Ami. Versions follow [Semantic Versioning](https://semver.org/); each release is a `vX.Y.Z` tag that hosts install with `pnpm add github:woostack-labs/cherami#vX.Y.Z`. To release, rename `Unreleased` to the version and date (`## [0.1.0] - 2027-01-15`), merge that to main, and run `pnpm release` (see the README).

## [Unreleased]

Comments on posts, off unless you turn them on with the new `comments` setting, with the post's changes among them, and webhook events for them. Every board needs the new migration, `0006_comments.sql`, before it deploys, whether or not it turns comments on: the new version reads its table and columns on every page.

### Upgrade

1. Install the new tag in the board. In the board's folder, `pnpm exec cherami upgrade` installs it and names the new migration.
2. Apply the new migration, `0006_comments.sql`, to the deployed database, then deploy. On a Worker, `pnpm exec wrangler d1 migrations apply DB --remote`, then `pnpm exec wrangler deploy` (the `deploy` script `cherami init` writes runs both, in that order); on a Node server or Vercel, `cherami migrate`, which your deploy already runs. It adds the `comments` table and a `comments_locked` column on `posts` (0 for every existing post), and lets the admin record (`moderation_events`) hold comment events. On SQLite (D1, libSQL and Turso) that last part copies `moderation_events` into a new table with the new rules, keeping every row; on Postgres it changes the table's checks in place. A board that deploys before migrating answers 500 and `/api/health` reports `database_not_migrated`.
3. Check the live board: `pnpm exec cherami check <board url>`.

No config change is needed: without `comments`, the board looks and works as before. If you wrote your own database adapter, it keeps working on boards that leave comments off; see "Comments" in [Write a database adapter](https://landing.cher-ami.workers.dev/docs/guides/database-adapter/) to support them. If you run `databaseContract` from `cherami/testing` on it, its setup now returns `deletePost` beside `db`: a function that deletes a post straight in your database, as your host would, so the suite can check that a post's comments go with it.

### Added

- Comments. Set `comments` to `"signed-in"` (anyone signed in can comment), `"authors"` (the post's author and the admins) or `"admins"` (the admins only); `false`, the default, keeps them off. Everyone who can see a post reads its comments, oldest first, 20 at a time. A comment is plain text, 1 to 2,000 characters, with its line breaks kept, and an admin's has an Admin badge. Each person can post 10 comments in 10 minutes and 100 a day. Authors delete their own comments; a deleted comment is gone for good, and so are its hide and unhide lines in the post's record. Admins lock a post's comments, which stops new ones, and hide a comment, which removes it for everyone else; both show among the comments, with who did it and when. Hiding a post hides its comments, and deleting a post deletes them. List rows show each post's comment count. See [Turn on comments](https://landing.cher-ami.workers.dev/docs/guides/comments/).
- With comments on, a post's page lists its changes among its comments, oldest first, each with who made it: "Rae T. marked this [Planned]", "Rae T. closed comments", "Rae T. reopened comments" and "Rae T. edited the post" for everyone, and for admins also hiding or unhiding a comment or the post and removing an image, marked as admin-only. Admins' record line under the post gives way to this list on the post page; the record item in the list's More (⋯) menu stays. With comments off, the post page is as before.
- `GET /api/posts/:id/timeline` answers a post's comments and changes in one list, `{ entries, nextCursor, count }`, a page of 20 comments with the changes among them, each page ending just before the next one's first comment. With comments off, it answers 404.
- Routes: `GET` and `POST /api/posts/:id/comments`, `DELETE /api/comments/:id` (the comment's author) and `PATCH /api/comments/:id` with `{ hidden }` (admins). `PATCH /api/posts/:id` takes `commentsLocked`. With comments off, the comment routes answer 404. Posts carry `commentCount` once they have visible comments, and `commentsLocked: true` when locked.
- Webhook events `comment.created`, `comment.deleted`, `comment.hidden` and `comment.unhidden`, each with the `comment`: its `id`, `body`, `createdAt`, `hidden` and `author` (`displayName`, `hostUserId` and `admin`). `cherami/host` exports its type, `WebhookComment`. On a board with comments on, every event's `post` also has `commentCount` once it has visible comments and `commentsLocked: true` while they're locked. The `comment.hidden` and `comment.unhidden` type is the change the admin's request made.
- The MCP server's `get_post` returns a post's visible comments, and `list_posts` and `get_post` give each post's `commentCount`.
- `Database` has an optional `comments` (`CommentRecords`, including `events`, a post's recorded changes for its timeline), which the built-in D1, libSQL and Postgres adapters have; a board with comments on refuses to start without it. The `databaseContract` suite checks it, for an adapter that has it. `cherami` exports `PUBLIC_EVENT_KINDS`, `TIMELINE_EVENTS_MAX` and the `CommentRecords`, `CommentRecord`, `CommentPostState`, `TimelineEventRecord`, `PostComment`, `CommentPage`, `TimelineEntry`, `TimelineEvent`, `TimelinePage` and `CommentsSetting` types, and `cherami/config` exports `COMMENT_MODES`.
- Webhooks. List your own endpoints in the new `webhooks` config field, `[{ url, events?, secret }]`, and the board sends each one a signed `POST` when a post is created (`post.created`), edited (`post.edited`), moved to a new status (`post.status_changed`, with `previousStatus`), hidden (`post.hidden`) or unhidden (`post.unhidden`), or when an image's removal from it is final (`image.removed`, sent once the 20-second Undo window has passed and the board deletes the file; a removal that's undone sends nothing). Each event holds the post, the board's name and address, and who made the change (`actor`: `displayName`, `hostUserId` and `admin`). `events` picks which ones a webhook gets; left out, it gets all of them. `secret` names the environment variable (a Worker secret on Cloudflare) that holds the signing secret, never the secret itself. URLs must be `https`, except a `localhost` receiver for a board on `localhost`. See [Send webhooks](https://landing.cher-ami.workers.dev/docs/guides/webhooks/).
- Requests are signed as [Standard Webhooks](https://www.standardwebhooks.com/) define (`webhook-id`, `webhook-timestamp` and `webhook-signature`, HMAC-SHA256), so any Standard Webhooks library verifies them. `cherami/host` exports `verifyWebhook(request, secret)`, which checks a request and returns its event, `WebhookVerificationError`, `WEBHOOK_EVENTS` and the `WebhookPayload`, `WebhookPost`, `WebhookActor` and `WebhookEventType` types. `verifyWebhook` checks the headers before reading the body, signs the body once and compares at most 10 signatures in constant time.
- Delivery runs after the change is saved, in the platform's `waitUntil` on Cloudflare and Vercel and in the same process on Node, so a request never waits on or fails because of a webhook. Each event gets up to 3 attempts with the same `webhook-id`, each with a 10-second timeout; a 2xx answer counts as delivered, and a failed event is logged with its ID.
- A missing webhook secret, or one that isn't `whsec_` and at least 24 bytes in base64, stops a Node server or Vercel Function when it starts, and fails a Worker's requests (500) with the message in its log, naming the webhook. A webhook with a non-`https` URL, unknown `events` or a secret value in place of a variable name stops `cherami build`.
- `ImageRecord`, what a database adapter's `images.find` returns, has an optional `removedBy: { hostUserId, displayName } | null`: who removed the image. The built-in D1, libSQL and Postgres adapters fill it in. A custom adapter compiles and runs as before, but without `removedBy` the board sends no `image.removed` events, and the `databaseContract` suite now checks for it, so a custom adapter's contract run fails until its `find` returns it (`LEFT JOIN` the user in `removed_by`, as the built-in adapters do).
- `BoardInputs` (for `createHandler`) takes an optional `env`, the environment variables the board reads webhook secrets from; `serve` and `createFunction` pass `process.env`. The `WebhookConfig` type is exported from `cherami` and `cherami/config`.

Boards without `webhooks` work exactly as before: nothing is sent and nothing else changes.

## [0.7.0] - 2026-12-10

Boards on a Node server or on Vercel can take image uploads now, as Worker boards on R2 already could. Turn on `images` and pass `storage`: `s3Storage` from the new `cherami/s3` entry keeps the images in any S3-compatible bucket, such as AWS S3, R2, Backblaze B2, Tigris or MinIO, and `vercelBlobStorage` from the new `cherami/vercel-blob` entry keeps them in a private Vercel Blob store. A new guide, [Write a storage adapter](https://landing.cher-ami.workers.dev/docs/guides/storage-adapter/), covers keeping them anywhere else. Install it with `pnpm add github:woostack-labs/cherami#v0.7.0`.

Boards on 0.6.0 keep working with no config change: sign-in with the shared secret, a key pair or in-process `keys` works as before, sessions survive the upgrade, and Worker boards keep their images in R2 exactly as before. This release has no new migration. If you wrote your own storage adapter, or code that reads a stored file's `size`, see "If you wrote your own storage adapter" below: `StoredFile.size` can now be null.

### Upgrade from 0.6.0

1. Install the new tag in the board. In the board's folder, `pnpm exec cherami upgrade` installs it; by hand, it's `pnpm add github:woostack-labs/cherami#v0.7.0`. `cherami/host` hasn't changed in this release, so your app's server can stay on 0.6.0 or move with the board.
2. Deploy. There's no new migration: `dist/migrations` and `dist/migrations-postgres` are the same as in 0.6.0 (and 0.4.0), so `wrangler d1 migrations apply` (or `cherami migrate`) has nothing to do, and running it is safe. On a Node server, rebuild with `pnpm exec cherami build` before the new version starts; on Vercel, the build command does it.
3. Check the live board: `pnpm exec cherami check <board url>`.

No config change is needed. A Worker board with an R2 bucket bound as `IMAGES` keeps its images and its setup. A Node or Vercel board without `storage` works as before; to turn image uploads on there, follow [Turn on image uploads](https://landing.cher-ami.workers.dev/docs/guides/images/). A board on 0.5.0 can come straight to 0.7.0: read 0.6.0's upgrade notes for its custom CSS changes, and there's no migration since 0.4.0.

`aws4fetch` and `@vercel/blob` are optional peer dependencies. Install `aws4fetch` only to use `cherami/s3`, and `@vercel/blob` 2.4 or later only for `cherami/vercel-blob`. A board that uses neither installs neither, and `cherami`, `cherami/node` and `cherami/vercel` import without them.

#### If you wrote your own storage adapter

- **`StoredFile.size` is now `number | null`.** It's what a `FileStorage`'s `get` returns. Null means the storage can't tell the file's size, and the board then serves the image without a `Content-Length` instead of a wrong one. An adapter that returns a number compiles and works as before. Breaking only for code that reads `size` from a `StoredFile`, such as a wrapper around an adapter or a test: it has to handle null.
- A `HEAD` request for an image now cancels the body stream your `get` returned, since the board sends no body. Release whatever the stream holds, such as an open download, when it's cancelled.

Type changes, for code beyond the config:

- `StoredFile.size` is `number | null`, as above.
- New: the optional `storage?: FileStorage | null` in `ServeOptions` (`cherami/node`) and `FunctionOptions` (`cherami/vercel`), so existing code compiles.
- New entries: `cherami/s3` exports `s3Storage` and the `S3StorageOptions` type (`{ endpoint, region, bucket, accessKeyId, secretAccessKey }`), and `cherami/vercel-blob` exports `vercelBlobStorage` and the `VercelBlobStorageOptions` type (`{ token? }`).
- Nothing else changed: `cherami/config`, `cherami/host` and `cherami/testing` are as in 0.6.0, and so is every other type `cherami` exports, `FileStorage`, `Database`, `PostQuery` and `AuthAdapter` included.

### Added

- Image uploads on a Node server and on Vercel. `serve` (`cherami/node`) and `createFunction` (`cherami/vercel`) take a new `storage` option, passed to the board the way `database` is; left out, the board has no file storage, as before. Two adapters ship for it:
  - `s3Storage({ endpoint, region, bucket, accessKeyId, secretAccessKey })` from the new `cherami/s3` entry keeps images in any S3-compatible bucket (AWS S3, R2 through its S3 API, Backblaze B2, Tigris, MinIO and the like), signing requests with `aws4fetch`. It runs on Node, Vercel and Workers.
  - `vercelBlobStorage({ token? })` from the new `cherami/vercel-blob` entry keeps them in a private Vercel Blob store through `@vercel/blob` 2.4 or later, with the project's OIDC token on Vercel and `BLOB_READ_WRITE_TOKEN` elsewhere.

  Both packages are optional peer dependencies: install `aws4fetch` or `@vercel/blob` only for the adapter you use. Both adapters pass `storageContract`, delete in batches of 1,000 and ignore missing keys. Images are still served only by the board, at `/api/images/<id>`, with the same checks and privacy rules as with R2.

- New guide: [Write a storage adapter](https://landing.cher-ami.workers.dev/docs/guides/storage-adapter/). [Turn on image uploads](https://landing.cher-ami.workers.dev/docs/guides/images/) now covers all three hosts.

### Changed

- The error when `images` is on and the board has no file storage names the fix for its platform. A Worker says "cherami: `images` is on, but the board has no file storage. Bind an R2 bucket as IMAGES in wrangler.jsonc, or turn `images` off.", and a Node server, a Vercel Function or `createHandler` says "… Pass `storage`, such as s3Storage from cherami/s3 or vercelBlobStorage from cherami/vercel-blob, or turn `images` off.", in place of "Node and Vercel hosts can't store images yet".
- `StoredFile.size`, what a file storage adapter's `get` returns, is now `number | null`: null when the storage can't tell the file's size, and the board then serves the image without a `Content-Length`. Adapters that return a number compile and work as before; only code that reads `size` from a `StoredFile` has to handle null.

### Fixed

- A `HEAD` request for an image, `/api/images/<id>`, cancels the stored file's body stream instead of leaving it open, so the storage can close its download.

## [0.6.0] - 2026-12-09

People can search the board: a "Search posts" field above the status filter and sort narrows the list as they type, and the search lives in the address, so a link keeps it. The account menu is clearer, with the person's initials, name and how they signed in in one row, and a short Admin badge for admins. And `newPostNote` puts an optional note, with a link, at the top of the New post sheet, such as "Found a bug? Tell Lantern support". Install it with `pnpm add github:woostack-labs/cherami#v0.6.0`.

Boards on 0.5.0 keep working with no config change: sign-in with the shared secret, a key pair or in-process `keys` works as before, and sessions survive the upgrade. Search shows on every board that has posts, with no setting to turn on. This release has no new migration. If your custom CSS styles the account menu's `.ca-role` class, see "If you use custom CSS" below: that class is gone.

### Upgrade from 0.5.0

1. Install the new tag in the board. In the board's folder, `pnpm exec cherami upgrade` installs it; by hand, it's `pnpm add github:woostack-labs/cherami#v0.6.0`. `cherami/host` hasn't changed in this release, so your app's server can stay on 0.5.0 or move with the board.
2. Deploy. There's no new migration: `dist/migrations` and `dist/migrations-postgres` are the same as in 0.5.0 (and 0.4.0), so `wrangler d1 migrations apply` (or `cherami migrate`) has nothing to do, and running it is safe. On a Node server, rebuild with `pnpm exec cherami build` before the new version starts; on Vercel, the build command does it.
3. Check the live board: `pnpm exec cherami check <board url>`.

No config change is needed. A board on 0.4.0 can come straight to 0.6.0: read 0.5.0's upgrade notes for its license change, which still apply, and there's no migration since 0.4.0 either.

#### If you use custom CSS

- **The `.ca-role` class is gone.** It was the "Admin on this board" line under an admin's name in the account menu. That line is now a short Admin badge beside the name, `.ca-admin-badge`, in the menu's new summary row, `data-ca="account-summary"`. A rule on `[data-ca="account-menu"] .ca-role` now matches nothing and is safe to leave, but it no longer styles anything: move it to `[data-ca="account-summary"]` for the row or `.ca-admin-badge` for the badge.
- The account menu's summary is laid out anew: the initials (`.ca-avatar`, as on the header button), then the name over "Signed in with …", then a separator before Sign out. Rules on `[data-ca="account-menu"] p` still match the name and "Signed in with …" text; check that they still look right.
- The search field's row sits inside `data-ca="board-controls"`, above the status filter and sort, and on phones the status and sort menus now sit on the row under it. If your CSS lays out the controls row, check it on a phone and a wider screen.

If your config renames `labels.adminRole`, set `labels.adminBadge` too: `adminRole` is now what screen readers read for the badge, and the badge itself shows `adminBadge` ("Admin" unless you change it).

Type changes, for code beyond the config:

- Breaking only for code that builds a whole `Labels` object, such as a test fixture: it has new required labels, `searchLabel`, `searchPlaceholder`, `clearSearch`, `searchEmptyTitle`, `searchEmptyBody`, `searchCount` (`{ one, other }`), `searchCountMore` and `adminBadge`. A config's `labels` takes any of them, all optional, so configs compile as before, and code that starts from `DEFAULT_LABELS` gets them.
- New: the `NewPostNote` type (`{ text, link?: { label, href } }`), exported from `cherami/config`, and the optional `CheramiConfig.newPostNote` and `PublicConfig.newPostNote`, so existing code compiles.
- Nothing else changed: `cherami/host`, `cherami/node`, `cherami/vercel`, `cherami/testing` and the adapter types (`Database`, `PostQuery`, `AuthAdapter`, `FileStorage`) are as in 0.5.0.

### Added

#### Search

- A "Search posts" field on its own row above the status filter and sort, on phones and wider screens, whenever the board has posts. The list narrows as people type (after a 250 ms pause, or at once on Enter), keeps the chosen sort and status, and pages through the results with Show more. × or Escape clears it. Screen readers hear the number of matches; the status counts don't change while searching.
- The search lives in the URL as `?q=`, so links, reloads and Back keep it, and typing replaces the history entry instead of adding one per keystroke.
- A search with no matches gets its own state, "No ideas match “…” yet", with New post and Clear search.
- `GET /api/posts` takes the search as `q`: a post matches when every word is in its title or details, in any case. At most 200 characters; longer gets 400. It works alongside `sort`, `status`, `cursor` and the admin's `hidden=true`.
- New labels: `searchLabel`, `searchPlaceholder`, `clearSearch`, `searchEmptyTitle`, `searchEmptyBody`, `searchCount` (`.one` and `.other`) and `searchCountMore`. New page parts: `data-ca="search"`, `"search-input"` and `"search-clear"`; the no-results state is `data-ca="empty"` with `data-reason="search"`.

#### A clearer account menu

- Its top is now one summary row: the same initials as the header button, then the name with "Signed in with …" under it, and a line separating it from Sign out. Admins see a short Admin badge beside their name, and screen readers hear the full role ("Admin on this board") once. Long names end in an ellipsis, and the menu stays at most six targets wide (264px by default).
- New label `adminBadge` (default "Admin"); `adminRole` is now what screen readers read for the badge. Custom CSS can restyle the row through the new page part `data-ca="account-summary"` and the badge through `.ca-admin-badge`. The old `.ca-role` class is gone.

#### The New post note

- `newPostNote`, an optional note at the top of the New post sheet, above the Title field, with an optional link after its text: `newPostNote: { text: "Found a bug?", link: { label: "Tell Lantern support", href: "https://lantern.example/support" } }`. It's muted small text with only the link underlined, and the link opens in a new tab. An admin's Edit post sheet doesn't show it, and custom CSS can restyle it through the new page part `data-ca="post-note"`. Boards that don't set it get the same page as before.
- `link.href` must be a full http(s) address: anything else stops `cherami build` and the Worker's start with "cherami: `newPostNote.link.href` must be a full http(s) address, such as https://example.com/issues".

### Fixed

- A search word longer than 48 characters, such as a pasted address, no longer fails on D1 with "LIKE or GLOB pattern too complex". MCP `list_posts` answered with an error for one. The D1 and libSQL adapters now match words with `instr` instead of `LIKE`, with the same results: every word in the title or details, A to Z in any case, and `%` and `_` as plain characters.

### Contributors

These change only how the repository is developed.

- Cher Ami has its own feedback board, `apps/feedback`, at https://feedback.cher-ami.workers.dev: an ordinary host on a release tag, with GitHub sign-in. CI builds it, and `.github/workflows/feedback.yml` deploys it after an approval.
- The landing page, the docs, the README and CONTRIBUTING link to it for ideas and requests; bugs still go to GitHub issues.

## [0.5.0] - 2026-12-09

Cher Ami is now licensed under the GNU AGPL v3 (`AGPL-3.0-only`) instead of MIT, with one additional term under its section 7(b): every page a board serves shows the "Powered by Cher Ami" notice, with its link, and it can be restyled but not hidden, removed or obscured. No setting turns it off. v0.1.0 to v0.4.0 were released under the MIT License and stay under it. The repository also moved to [woostack-labs/cherami](https://github.com/woostack-labs/cherami), so the install line is now `pnpm add github:woostack-labs/cherami#v0.5.0`; the old path redirects.

Boards on 0.4.0 keep working with no config change: the shared secret, a key pair and in-process `keys` sign in as before, and sessions survive the upgrade. This release has no new migration.

### Upgrade from 0.4.0

1. Read the license change below. The notice now shows on every page whatever the config says, and the AGPL's section 13 matters if you've modified Cher Ami's code and people use your version over a network.
2. Install the new tag in the board, and in your app's server too if it uses `cherami/host`. In the board's folder, `pnpm exec cherami upgrade` installs it. The 0.4.0 `cherami upgrade` still installs from the old path, `github:howarewoo/cherami#v0.5.0`, which redirects and works; to record the new path, install by hand instead: `pnpm add github:woostack-labs/cherami#v0.5.0`.
3. Deploy. There's no new migration: `dist/migrations` and `dist/migrations-postgres` are the same as in 0.4.0, so `wrangler d1 migrations apply` (or `cherami migrate`) has nothing to do, and running it is safe. On a Node server, rebuild with `pnpm exec cherami build` before the new version starts; on Vercel, the build command does it.
4. Check the live board: `pnpm exec cherami check <board url>`.

No config change is needed. If your config sets `poweredBy` or `labels.poweredBy`, it still type-checks and the board still starts, but the setting does nothing: the board logs one warning, on the first request it serves after it starts, naming the option and saying it can be removed. Remove it when you can.

Type changes, for code beyond the config:

- Breaking for code that reads `PublicConfig.poweredBy`: it's gone, since the notice always shows.
- Breaking for code that reads the resolved `Labels.poweredBy` as a string: it's now optional and `@deprecated`, and it's left out of the resolved labels and of `DEFAULT_LABELS`.
- `CheramiConfig.poweredBy` and the config's `labels.poweredBy` are `@deprecated` and ignored. They still compile.
- New and optional, so existing code compiles: `BoardConfig.ignored`, the config options the board ignores and warns about.

### Changed

#### License

- The license is `AGPL-3.0-only`, with an additional term under its section 7(b): you must keep the "Powered by Cher Ami" notice, with its link, in the user interface of every page the board (or any work based on it) serves, legible to anyone using the board over a network. You may restyle it to match your design but may not hide, remove or obscure it. The full terms are in LICENSE; the README's License section and the docs' [License](https://landing.cher-ami.workers.dev/docs/reference/license/) page summarise them.
- If you modify Cher Ami and people interact with your modified version over a network, the AGPL's section 13 says your version must prominently offer all of them an opportunity to receive its Corresponding Source, by providing access to it from a network server at no charge. LICENSE has the full conditions.
- These parts stay under the MIT License, as LICENSE lists them: `cherami/host` (`packages/cherami/src/host/`, and `packages/cherami/src/config/location.ts`, which it uses) and, in a release, their build (`dist/lib/host.js`, `dist/lib/host.d.ts` and the chunks they import that are built from those files); every file `cherami init` writes into your folder; and the `theme.css` that `cherami theme` writes. Their source files, and the files `cherami init` and `cherami theme` write from now on, start with `SPDX-License-Identifier: MIT`; Cher Ami's other TypeScript, JavaScript, CSS and Astro source files start with `SPDX-License-Identifier: AGPL-3.0-only`. The copyright line is "Copyright (C) 2026 the Cher Ami authors".
- The `license` field of the package and of the release `package.json` is `AGPL-3.0-only`.
- Outside contributions need a signed contributor license agreement: see CONTRIBUTING.md and CLA.md.

#### The notice

- The footer's "Feedback board by Cher Ami" credit is now a "Powered by Cher Ami" link to the project, with the Cher Ami pigeon mark, on every page: the list, a post, an admin's views and behind the sign-in sheet. Its text is fixed. It's small and muted, a 44px tap target, and styled by the theme contract; custom CSS can restyle it through `data-ca="powered-by"`.

#### Repository

- The repository moved to [woostack-labs/cherami](https://github.com/woostack-labs/cherami). Install lines are now `github:woostack-labs/cherami#<tag>`, `cherami init` prints them, and `cherami upgrade` and `cherami upgrade --check` read tags from there and install from there. The release `package.json` has `repository: github:woostack-labs/cherami`. Old URLs and install lines redirect, so boards that pin the old path keep working.

### Deprecated

- `poweredBy` and `labels.poweredBy` are ignored: no setting hides the notice or changes its text. They still type-check, and the board logs a warning once when a config sets either; remove them.

### Fixed

- A logo with a dark version (`logo.srcDark`) is centred on the board name in the header, instead of sitting about 6–8px above it. The "Feedback" label stays on the name's baseline.
- The account menu's Sign out label is centred in its row, so the space under it is the menu's padding and no more.

### Contributors

These change only how the repository is developed.

- The landing page and docs moved to Cher Ami's own Cloudflare account as the `landing` Worker, at https://landing.cher-ami.workers.dev, still deployed by Workers Builds. The demo board (`apps/app`) is set up there as the `app` Worker, not deployed yet.

## [0.4.0] - 2026-12-08

Sign-in is simpler. The board and your app can share one secret, `CHERAMI_SECRET`, and `signInHandler` from `cherami/host` is your app's whole sign-in route: no key pair to make, no key set to publish and no `host.jwksUrl` to set. With `host.autoSignIn`, people already signed in to your app open the board signed in, with no Sign in tap, and `createLaunchUrl` makes a link that opens the board signed in from a native app. A board can also live on a path of your site, such as `https://lantern.example/feedback`, from one setting, `url`; people can attach up to 4 images to a new post when you turn uploads on; and `cherami check` tests a live board and your app's sign-in route after a deploy.

Boards on 0.3.0 keep working with no config change: key pairs, `origin`, and boards that leave the new settings out behave as before. Every board needs the new migration, `0005_images.sql`, before it deploys.

### Upgrade from 0.3.0

For a board on Cloudflare Workers:

1. Install the new tag in the board, and in your app's server too if it uses `cherami/host`. In the board's folder, `pnpm exec cherami upgrade` installs it and names the new migration; by hand, it's `pnpm add github:howarewoo/cherami#v0.4.0`.
2. Apply the new migration, `0005_images.sql` (the `post_images` table), to the deployed database, then deploy. Do it whether or not you turn images on: the new version reads that table.

   ```sh
   pnpm exec wrangler d1 migrations apply DB --remote
   pnpm exec wrangler deploy
   ```

   The `deploy` script `cherami init` writes (`pnpm run deploy`) runs both, in that order. Run `pnpm exec wrangler d1 migrations apply DB --local` first to try it with `wrangler dev`.

3. Check the live board: `pnpm exec cherami check https://feedback.lantern.example`, in the board's folder so it reads `cherami.config.ts`. It exits with 1 and names the problem when something's wrong.

On a Node server, with libSQL or Postgres, install the tag, then run `pnpm exec cherami build` and `pnpm exec cherami migrate` (with `DATABASE_URL` set) before the new version starts. On Vercel, the build command from the guide (`cherami build --out public && cherami migrate`) does both on the next deploy.

Nothing else is required. A board with `origin`, a key pair (`host.jwksUrl`, or `jwtAuth({ origin, host, keys })` in your own Worker) and no `images` signs in and serves as it did on 0.3.0, and sessions survive the upgrade. The new settings are all optional:

- **The shared secret, in place of a key pair.** A board with both accepts tokens signed with either, each checked only its own way, so the move has no gap: set `CHERAMI_SECRET` on the board (`pnpm exec wrangler secret put CHERAMI_SECRET`) and deploy it; switch your app to `secret` or `signInHandler` and deploy it; then remove `host.jwksUrl` and your key set route. A Worker that passes its own `jwtAuth({ origin, host, keys })` reads no secret by itself: add `secret: env.CHERAMI_SECRET` to that call, and drop the `auth` adapter once the key pair is gone. See "Move from a key pair to the secret" in Connect sign-in.
- **`host.autoSignIn: true`**, automatic sign-in. It's off unless you set it; `cherami init` sets it for new boards. Turn it on only once your sign-in route answers `prompt=none`: `signInHandler` does, and a route of your own checks `isNoPrompt(request)` and calls `handoffRedirect` with `user: null` for someone signed out.
- **Launch links.** Your app's server calls `createLaunchUrl({ boardUrl, secret | key, user, path? })` and your native app opens the link. The board needs nothing new beyond sign-in, with the secret or a key pair; a custom auth adapter without `verifyLaunch` refuses them.
- **`url` in place of `origin`.** `origin` keeps working for a board at the root of its host. `url` takes the same address, or one with a path such as `https://lantern.example/feedback`; at the root of a host the token audience stays the origin, so your app's tokens still work. Set one of them, not both. In `cherami/host`, `boardUrl` is the new name for `boardOrigin`, which still works.
- **Image uploads**, off by default: set `images: true` and bind an R2 bucket as `IMAGES` in `wrangler.jsonc`. A board with `images` on and no bucket refuses to start. Only Worker boards can store images for now.
- **`cherami check`** after every deploy, as above. With the secret (`--secret`, or `CHERAMI_SECRET` from the environment or `.dev.vars`) it also signs a test user in and out.

The board now refuses an `origin` that isn't an `http(s)` origin with no path, user info, query or fragment, where any string used to pass; a working 0.3.0 board's `origin` already is one.

Type changes, for code beyond the config:

- Breaking for code that reads the resolved labels: `Labels.hiddenNoticeBody` is `{ one, other }`, not a string. The config's `labels.hiddenNoticeBody` widened to a string or `{ one?, other? }`, so a string override keeps compiling and working.
- Breaking for code that extends `MintOptions` as an interface: it's now a type taking exactly one of `secret` or `key`, so use an intersection (`&`). `handoffRedirect` takes the new `HandoffRedirectOptions`, whose `user` can be `null`. `checkReturnTo`'s second argument is the board's `url` (for a board at the root of its host, its origin, as before).
- Breaking for code that extends `JwtAuthOptions` as an interface: it's now a type taking exactly one of `url` or `origin`, with an optional `secret`. `jwtAuth({ origin, host, keys })` compiles and works as before.
- Breaking for an exhaustive `switch` over `ModerationEvent.kind` (a post history entry): it can be `"image_removed"`.
- Breaking only for code that builds these objects whole, such as a test fixture: `Labels` has new required labels (the launch banner's and the images'), `BoardConfig` has `url`, and `PublicConfig` has `basePath` and `images`.
- New and optional, so existing code compiles: `Database.images` (`ImageRecords`), `AuthAdapter.verifyLaunch`, `Adapters.storage`, `BoardInputs.secret` and `storage`, `Env.CHERAMI_SECRET` and `IMAGES`, `secret` in `serve`'s and `createFunction`'s options, `PostInput.images`, `PostSummary.imageCount`, `PostDetail.images` and `PublicConfig.signIn.auto`.

### Added

#### Simpler sign-in

- Sign-in with a shared secret. Set `CHERAMI_SECRET` (at least 32 bytes, used as it is, never decoded) on the board and in your app, and the board accepts HS256 handoff tokens signed with it, with no `host.jwksUrl`. On Cloudflare it's a Worker secret (`wrangler secret put CHERAMI_SECRET`, or `.dev.vars` locally); `serve` from `cherami/node` and `createFunction` from `cherami/vercel` read the environment variable, or take `secret`; `createHandler` takes `secret` in its inputs; `jwtAuth` takes `secret`. A board mounted in your app's own Worker reads the same binding with nothing else to wire up. The secret is never read from `cherami.config.ts`, logged or returned by any route, an empty `CHERAMI_SECRET` counts as unset, and a board with a secret under 32 bytes refuses to start (a Worker answers 500 and logs `cherami: CHERAMI_SECRET is {n} bytes; it needs at least 32.`).
- `signInHandler({ boardUrl, secret | key, getUser, signIn })` in `cherami/host`: the whole sign-in route as a `(request) => Promise<Response>` fetch handler for Workers, Node, Vercel and Hono (`c.req.raw`). It answers 400 for a `return_to` that isn't on the board's exact address with a sign-in state, sends someone signed out through your app's `signIn` and back to the same URL, and otherwise redirects (303) back to the board with a fresh token.
- `mintHandoffToken` and `handoffRedirect` take `secret` as an alternative to `key`. `publicJwks` still refuses `oct` keys, so the secret is never published. `checkReturnTo` (and so `handoffRedirect` and `signInHandler`) now also refuses a `return_to` with user info (`https://u:p@board/…`).
- `cherami init` makes a new 32-byte secret in `.dev.vars` (which the `.gitignore` it writes now ignores, in place of `.signing-key.json`), keeps one already there, and prints the commands to set it on the board and in your app, never the secret itself. It no longer asks for `host.jwksUrl` and `host.issuer`; `--jwks-url` (and `--issuer`) still write a key-pair board, with no secret.
- Automatic sign-in, `host.autoSignIn`, off by default and on in `cherami init`'s config. On the first visit in a browser session with no board session, the board's page opens `host.signInUrl` once with `prompt=none` ("don't prompt", as in OpenID Connect), keeping the page's path and query and the tab's sign-in state. Someone signed in to your app comes back with a token and lands signed in on that page; someone signed out comes back with "not signed in" (`#error=login_required`, no token, read only with the tab's state) and sees the board signed out, with Sign in working as before. Until it knows who's there, the page renders nothing rather than the board signed out. It tries once per browser session, noted in a session cookie (`__Host-cherami_auto_sign_in`, or `__Secure-cherami_auto_sign_in` under the board's path) so new tabs and reloads don't try again, and not again after someone signs out on the board. It never runs for `/mcp`, the API, crawlers or visitors without JavaScript (the server never redirects), and skips the round trip when your app's sign-in route doesn't answer within 3 seconds. A token that fails leaves the board quietly signed out.
- `signInHandler` answers "don't prompt" requests: someone signed out goes straight back with "not signed in", and `signIn` isn't called. `handoffRedirect` takes `user: null` for the same answer, `isNoPrompt(request)` says whether the board asked, and `PROMPT_PARAM` and `NOT_SIGNED_IN` name the parameter and the answer. `cherami init`'s key-pair route checks `isNoPrompt`.
- Launch links, for opening the board signed in from a native app (or any app server). `createLaunchUrl({ boardUrl, secret | key, user, path? })` in `cherami/host` returns `<board url><path>#launch=<token>`. The launch token is its own kind, marked `typ: cherami-launch+jwt`: its audience is the board's address, it lives at most 60 seconds, the board accepts it once (its `jti` shares the used-token store), and it carries only `sub` and `name`, with no `nonce`. The board accepts it only at the new `POST /api/session/launch`, refuses it as a sign-in token, and refuses a sign-in token as a launch token, with the shared secret and with a key pair. `path` is board-relative: an absolute URL, `//host`, a backslash, an escaped slash or a `.` or `..` segment opens the board's home. The page takes the token out of the address bar before anything else runs, signs in, and skips automatic sign-in on that load; a used, expired or misdirected link shows the usual "Please sign in again".
- Not tied to the tab that opens it, a launch link signs in whoever opens it within its minute, so after one the board shows "Signed in as {name}. Not you? Sign out" under the header (page part `data-ca="launch-banner"`, labels `launchNotice` and `launchAnnounce`). It's announced once, politely, without moving focus, and stays until × or Escape, or the first page view after the person's first post or vote, remembered per tab. Its **Sign out** ends the session, shows the board signed out with focus on the header's **Sign in**, and has no Undo.
- `AuthAdapter.verifyLaunch(credential, now)`, optional, and `verifyLaunch` in the built-in `jwtAuth`. A custom adapter without it refuses launch links. The `Launch` type is exported from `cherami`.
- New guide: "Open the board from a native app", with an Expo `WebBrowser.openBrowserAsync` example and a plain server route. How sign-in works explains launch links and their trade-off.

#### Board location

- `url` in `cherami.config.ts`: the board's address, its own host (`https://feedback.lantern.example`) or a path on an existing one (`https://lantern.example/feedback`). Everything follows it: pages and the web app's links, the prebuilt UI's files and `/brand/`, the API, `/mcp`, image URLs and the links `/mcp` gives. At a path, the board answers only under it, and `/feedback` redirects (307, keeping the query) to `/feedback/`. The same build serves any address: the prebuilt UI's file URLs are now relative, and the board writes its path into them when it serves the page. The address must be an `http(s)` URL with no query, fragment or user info, and a path of letters, digits, `-`, `_` and `.` (no `.` or `..` segments).
- Sign-in follows the address. The token's audience is the board's `url` with no trailing slash, so a board on its own host keeps its origin as its audience and tokens minted before `url` still work, while two boards on one site never accept each other's tokens. `checkReturnTo`, `handoffRedirect` and `signInHandler` accept only pages on the board's exact address: for a board at `/feedback`, the same origin and `/feedback` or a page under it, by whole segments and case, refusing `/other`, `/feedbackx`, `/Feedback/`, `/feedback/../other` and any path with an escaped slash or backslash.
- At a path, the session cookie is `__Secure-cherami_session` with `Path=/feedback/`, sent only with the board's requests. `__Host-` requires `Path=/`, which would send the board's session with every request to the rest of the site; a board on its own host keeps `__Host-cherami_session` with `Path=/`.
- `boardUrl` in `cherami/host` (`signInHandler`, `handoffRedirect`, `mintHandoffToken`) and `url` in `jwtAuth`, for the board's address. `boardOrigin` and `origin` are their earlier names and still work for a board at the root of its host (only `boardOrigin`'s origin counts, as before). `checkReturnTo`'s second argument is the board's `url`, path included. `BoardConfig` has `url` (the address) and `basePath` beside `origin`, and `board_info` on `/mcp` gives `url` too.
- `cherami init --url <address>` (`--origin` still works, and it now asks for the address as its own host or a path) writes `url` in the config and, for a board on the web, the matching `routes` in `wrangler.jsonc`: a Custom Domain for its own host, or zone routes for the path and everything under it (`lantern.example/feedback` and `lantern.example/feedback/*`, with `zone_name`).
- New guide: "Serve the board on a path", with the zone routes and the trailing-slash redirect on Workers, the proxy on a Node server, and the build and routes on Vercel (`examples/vercel-host/vercel-path.json`). The Quick start shows both addresses, and the configuration reference documents `url`.

#### Image uploads

- Image uploads, off by default. `images: true` in `cherami.config.ts` lets a signed-in person attach up to 4 images (JPEG, PNG, WebP or GIF, 5 MB each) to a new post. The files go in an R2 bucket bound as `IMAGES`; a board with `images` on and no bucket refuses to start (on a Worker, every request answers 500 and the log says ``cherami: `images` is on, but the board has no file storage…``). Node and Vercel hosts can't store images yet. New guide: "Turn on image uploads".
- The New post sheet's **Images** field, when uploads are on: Add images, paste or drop, a strip of square previews with remove, upload progress and Retry, and a message for each refused file (HEIC, another type, over 5 MB or a 5th image). The browser shrinks photos to about 2000 pixels before uploading. Post waits for uploads and won't post while one has failed. The post page shows the images in one row at their own shape, 176 pixels tall on phones and 220 on wider screens, scrolling sideways with an edge fade, and ‹ › with a pointer; selecting one opens an enlarged view (‹ "2 of 4" ›, Escape returns focus). Admins get a More (⋯) menu on each image to open it or remove it, with Undo. List rows show an image icon and the count. All of it works by keyboard and screen reader; images are announced as "Image 2 of 4".
- Labels for all of it (`imagesLabel`, `addImages`, `imagesHint`, `openImage`, `viewerTitle`, `removeImageAction`, `recordImageRemoved`, the plural `imagesAdded` and `imagesCount`, and the rest in the configuration reference), theme variables `--ca-image-radius`, `--ca-image-surface`, `--ca-image-border`, `--ca-image-preview-height`, `--ca-image-preview-height-wide`, `--ca-size-image-preview`, `--ca-image-viewer-surface`, `--ca-progress-fill`, `--ca-progress-track` and `--ca-motion-duration-viewer`, and page parts `data-ca="image-field"`, `image-add`, `image-picks`, `image-pick`, `post-images`, `image-previews`, `post-image`, `image-admin`, `image-viewer`, `viewer-close` and `image-count`.
- `POST /api/images` uploads one image as the raw request body, for signed-in people on the board's own pages: the one route whose body isn't JSON. The board tells the type from the file's bytes (never SVG), refuses more than 5 MB, keeps only the parts each JPEG, PNG, WebP or GIF needs to show (so EXIF, XMP and C2PA, with any GPS position, comments, text and private data all go), and stores the file under a random ID. Uploads are rate limited per person (30 in 10 minutes, 100 a day), and one never attached to a post is deleted after an hour.
- `GET /api/images/<id>` serves an image from the board's own origin with its type, `X-Content-Type-Options: nosniff` and a long private cache. A hidden post's images answer 404 to everyone but admins.
- `POST /api/posts` takes `images`, up to 4 IDs of the author's own uploads, attached all or none. `PostSummary.imageCount` and `PostDetail.images` (`{ id, url, width, height }`) appear on posts that have images, and the MCP's `get_post` gives the images' full URLs.
- Admins remove an image with `DELETE /api/posts/<post>/images/<image>`: it's gone from the post at once, the post's history records `image_removed`, and `PUT` on the same address undoes it for 20 seconds. The file is deleted from the bucket by the clean-up after a write, 30 seconds or more after the removal, so it never races Undo. Turning `images` off later stops new uploads only: existing images keep showing, being served and being removable while the bucket stays bound. Without the bucket, posts show no images until it's back.
- Migration `0005_images.sql`, in `dist/migrations` and `dist/migrations-postgres`: the `post_images` table. Expand-only.
- `FileStorage`, the file storage adapter interface, with `r2Storage(bucket)` built in, `storage` in `createWorker`'s adapters and in `createHandler`'s inputs, and `storageContract` in `cherami/testing`. `Database` gains an optional `images` (`ImageRecords`); the D1, libSQL and Postgres adapters have it and pass the contract suite's new image cases. A custom database adapter without it keeps working on boards that leave images off.

#### cherami check

- `cherami check <board url>`: tests a live board at its own host or a path, reporting each step as pass, fail or skipped with the fix, and exits with 1 on any failure, for a deploy pipeline. Without a secret it only reads: the board answers at its address and its `url` setting matches it, its database is migrated, sign-in is configured, the app's sign-in route sends someone signed out to its sign-in with the return URL kept and answers 400 for a `return_to` off the board, with `host.autoSignIn` on it answers `prompt=none` with `login_required` and no login screen, and with a key pair, `host.jwksUrl` (from the folder's `cherami.config.ts`) has a usable key. With the shared secret (`--secret`, or `CHERAMI_SECRET` from the environment or `.dev.vars`, never printed) it signs a test user, `cherami-check`, in and out with a sign-in token and a launch token, and says whether a refusal is the wrong secret, the wrong audience or clock skew. The test user never posts, votes or moderates, the check fails if it's an admin, and it writes only what any sign-in writes. Each problem it reports has a row in the sign-in guide's troubleshooting, the Quick start ends with it, and the Node and Vercel guides run it after deploying.
- `GET /api/health`: `{ "status": "ok" }`, or 503 with `database_not_migrated` or `database_unavailable` (and `cherami: health check failed` in the log), from a read that needs every migration's tables. It tells nothing else about the board.

### Changed

- `host` without an address now says ``cherami: `host` needs `url`, the board's public address (the token audience)``. `origin` with a path is refused with a pointer to `url`, and a config with both `url` and `origin` is refused. `origin` (and `jwtAuth`'s `origin`) is now checked like `url` when the board starts: an `http(s)` origin with no user info, query or fragment, where any string used to pass.
- `cherami/host`'s address errors name `boardUrl` (or `boardOrigin`) and what's wrong with it, in place of `cherami/host: boardOrigin is not a URL`.
- When both are configured, the board accepts tokens signed with `CHERAMI_SECRET` and with your key pair, each checked only its own way: HS256 only with the secret, and only when it's set, so a key-pair board refuses every HS256 token and a forged header can't switch it to a secret; public-key algorithms only against the key set and `host.algorithms`; `none` never. A board with only the secret refuses ES256 and other public-key tokens.
- With built-in sign-in and neither a secret nor keys, the board's error is now ``cherami: `host.jwksUrl` is missing and CHERAMI_SECRET isn't set…``, and a Node server or Vercel Function refuses to start with it rather than failing each request.
- `MintOptions` in `cherami/host` is now a type that takes either `secret` or `key` (exactly one), with `HandoffRedirectOptions` for `handoffRedirect`. Code that passes options keeps compiling; code that `extends MintOptions` as an interface uses an intersection (`&`) instead.
- `host.issuer` is optional in the docs and `cherami init`. Without it, tokens with any issuer (or none) are accepted, as before.
- The docs lead with the secret and the handler: the Quick start and Connect sign-in use them, the key-pair steps moved to "Use a key pair", and How sign-in works, the troubleshooting tables and the configuration reference (`CHERAMI_SECRET`) cover both.

### Fixed

- The note an admin sees on a hidden post with 1 vote reads "Its 1 vote is kept and counts again once it’s back." in place of "Its 1 vote are kept and count again". `labels.hiddenNoticeBody` now has a form for 1 vote and one for any other count, `{ one, other }` like `labels.imagesCount`; 0 votes uses `other` ("Its 0 votes are kept…"). A plain string still works and is used for every count, so existing overrides keep working unchanged.

### Contributors

These change only how the repository is developed.

- CI runs a Workers smoke test: the demo board built and run in workerd through `wrangler dev`, with no Cloudflare account. The Workers, Node and Vercel smoke tests each run the same board at `https://feedback.example.test` and at `https://example.test/feedback`, changing only `url` and its route, and load it in headless Chrome, which must ask for nothing outside the board.
- The demo host, `examples/node-host` and `examples/vercel-host` sign in with the secret, and their smoke tests sign in end to end through `signInHandler`. The demo host's Lantern stand-in has `/open-feedback`, and the Workers, Node and Vercel smoke tests open a launch link in Chrome at a subdomain and at a path, and open it again to see it refused.
- The Workers, Node and Vercel smoke tests run the real `cherami check` against their board at its own host and at a path: it passes on the correct setup and names an unreachable board, an unmigrated database, a missing sign-in route, a route that accepts a foreign `return_to`, the wrong secret and the wrong audience, and the board's posts and votes are unchanged after it.
- The demo board (`apps/app`, with `examples/demo-host`'s config) has image uploads on, with a local R2 bucket in dev.

## [0.3.0] - 2026-12-07

A board can now run outside Cloudflare: on a plain Node server with a libSQL database (a SQLite file or Turso) or Postgres (Neon, Supabase or any Postgres server), in Docker, on Fly, Railway, Render or any VPS, or on Vercel with Turso or Postgres. Cloudflare Workers with D1 stays the default. `jwtAuth` can take your app's public keys in-process, so an app can serve the board from its own Worker. The board gains a Trending sort, and the new `cherami init` and `cherami upgrade` commands set a board up and move it to a newer release.

### Upgrade from 0.2.0

For a board on Cloudflare Workers:

1. Install the new tag in the board, and in your app's server too if it uses `cherami/host`: `pnpm add github:howarewoo/cherami#v0.3.0`. (`cherami upgrade` arrives in this release, so this one upgrade is by hand.)
2. Apply the new migration, `0004_trending.sql` (an index on votes for Trending), to the deployed database, then deploy:

   ```sh
   pnpm exec wrangler d1 migrations apply DB --remote
   pnpm exec wrangler deploy
   ```

   Run `pnpm exec wrangler d1 migrations apply DB --local` first to try it with `wrangler dev`.

There are no config or Wrangler changes. Two changes reach code beyond the config:

- Breaking for code that reads the resolved config: `ResolvedHost.jwksUrl` is now `string | null` (null when the config leaves `host.jwksUrl` out). `jwtAuth({ origin, host })` with the resolved config compiles and works as before.
- Breaking for custom database adapters: `listPosts` must handle `sort: "trending"` and the new required `now` field (see Trending below). The built-in D1, libSQL and Postgres adapters do.

### Added

#### New hosts and databases

- `cherami/node`: `serve({ config, database })` runs the board on a Node 22 server. It serves the files `cherami build` writes with the same content types and cache headers as Workers static assets, and answers every request as the configured `origin`, so sign-in and cookies work behind a proxy or TLS terminator. `clientIpHeader` names the header a proxy puts the client's address in, for the per-address rate limits. `nodeAssets(directory)` is its static file server on its own.
- `cherami/vercel`: `createFunction({ config, database })` is the board as a Vercel Function on the Node.js runtime, the default export of a file in `api/`. Vercel's CDN serves the files `cherami build` writes, through the routes in the guide's `vercel.json`. The function takes the client's address from Vercel's forwarded header and hands clean-up after each write to `waitUntil` from `@vercel/functions`, which a Vercel host installs.
- `libsqlDatabase(client)`, exported from `cherami`: a database adapter for a `@libsql/client` client, on a local `file:` database or Turso. It runs the same SQL and migrations as the D1 adapter. Install `@libsql/client` beside `cherami` to use it.
- `postgresDatabase(pool)`, exported from `cherami`: a database adapter for Postgres over a `pg` `Pool` (or anything with its `query` and `connect`, such as `@neondatabase/serverless`). It never names a prepared statement, so it works through Neon's pooled URL and Supabase's transaction pooler. Its migrations, the same schema as the SQLite ones, ship in `dist/migrations-postgres`. Install `pg` beside `cherami` to use it.
- `cherami migrate [--database <url>]` applies pending migrations to a libSQL database (`DATABASE_URL` by default, with `DATABASE_AUTH_TOKEN` for Turso) or a Postgres one (a `postgres://` or `postgresql://` URL; a CA certificate can come from `DATABASE_CA_CERT`). Each migration runs in a transaction and is recorded in `cherami_migrations`, so a second run changes nothing; on Postgres it also takes a lock, so two deploys migrating at once take turns. Run it from your deploy or build script: the server never applies migrations.
- `createHandler(config, { database, auth, assets })`, exported from `cherami`: the board as a function from a standard `Request` to a `Response`, with no Cloudflare types, for other platforms. `createWorker` is now the Cloudflare entry built on the same routes, with the same call, `adapters` and `wrangler.jsonc` as before.
- `@libsql/client`, `pg` and `@vercel/functions` are optional peer dependencies, alongside Vitest. Workers hosts install none of them, and the Workers entry never imports them.
- New guides, "Deploy on a Node server" (a Dockerfile, libSQL or Postgres, a custom domain behind a proxy) and "Deploy on Vercel" (the function, `vercel.json`, environment variables, the database, migrations in the build and the custom domain). `examples/node-host` and `examples/vercel-host` are working hosts. The adapter and CLI references cover the new exports and commands.

#### Sign-in

- `jwtAuth({ origin, host, keys })` takes an optional in-process key source: a function returning your app's public key set, such as one built with `publicJwks` from `cherami/host`. With it, the board never fetches `host.jwksUrl`, so an app that serves the board from its own Worker by hostname doesn't fetch its own domain. The keys are cached and reloaded for an unknown `kid`, like fetched keys. `host.jwksUrl` can be left out of the config when an auth adapter supplies the keys; without either, the board fails to serve every request with "cherami: `host.jwksUrl` is missing" until `host.jwksUrl` is set or `keys` are passed. The sign-in guide has a new section, "Mount the board in your own Worker".

#### Trending

- Trending, between Top and New: posts ranked by the votes they received in the last 7 days, then by total votes, then the newer post. `?sort=trending` opens it and survives a reload and Back; `/` still opens on Top. On phones the sort is now a compact menu beside the status menu, and each option says what it means. Desktop keeps the segmented control, now Top / Trending / New.
- `GET /api/posts?sort=trending`, with status filters, the admin's Hidden view and cursors, and `sort: "trending"` in the MCP's `list_posts`. An unknown sort's 400 now says `sort must be top, trending or new`.
- Labels `sortTrending` ("Trending"), `sortTopHint` ("Most votes"), `sortTrendingHint` ("Most votes this week") and `sortNewHint` ("Newest first"), and page parts `data-ca="sort-menu"`, `sort-menu-button`, `sort-menu-list`, `sort-menu-option` and `sort-menu-hint`.
- Migration `0004_trending.sql`: an index on `votes (post_id, created_at)` that keeps counting a post's recent votes cheap.
- For custom database adapters: `PostQuery.sort` can be `"trending"`, and `PostQuery.now` (required) is the time the 7-day window (`TRENDING_WINDOW`, exported from `cherami`) counts back from. A trending cursor must pin that window, so later pages count the same votes. The contract suite in `cherami/testing` checks all of it.

#### The cherami command

- `cherami init` writes a new Workers board's files into the current folder: `src/worker.ts`, `wrangler.jsonc`, `.gitignore`, `cherami.config.ts`, a starter `theme.css` and `logo.svg`, and `dev` and `deploy` scripts that apply the D1 migrations before `wrangler dev` and `wrangler deploy`. It asks its questions or takes every answer as a flag (`--origin`, `--name`, `--app-url`, `--sign-in`/`--no-sign-in`, `--jwks-url`, `--issuer`, `--sign-in-url`, `--admin`, `--yes`), never overwrites a file without `--force`, and prints the `cherami/host` code your app's server needs. The Quick start now uses it.
- `cherami upgrade` moves a board to the newest release tag, or `--to vX.Y.Z`: it finds the tags with `git ls-remote` (no token), installs with the folder's package manager (pnpm, npm, Yarn or Bun) and prints the changelog sections in between, then lists their incompatible changes and new migrations. `--check` only reports, exiting 0 when current and 2 when a newer release exists. It never applies migrations or deploys.

### Changed

- The board drops NUL characters (U+0000) from post titles and details, admins' edits, search words and display names, and refuses a sign-in whose user ID or token ID has one. Postgres can't store NUL, so every database adapter stores and finds the same text.
- Background clean-up after a write (expired sessions, sign-in tokens and rate-limit counters) also runs on platforms without `waitUntil`, unawaited; a failure is logged as `cherami: pruning expired rows failed` and never fails the response.
- The board's page is branded with plain string edits of the prebuilt `index.html` instead of Workers' `HTMLRewriter`, so every platform serves the same page. On Workers the page is unchanged.

### Fixed

- The header's brand label (such as "Feedback") now sits on the same text baseline as the product name, with any brand font or size.

### Contributors

These change only how the repository is developed.

- CI runs on GitHub-hosted runners for every pull request and push to main, and is the merge gate: `pnpm check`, the landing build, `pnpm build:package` and the `dist/` manifest check, plus a Postgres 17 service for the Postgres tests and smoke tests of `examples/node-host` (libSQL and Postgres) and `examples/vercel-host` (`vercel build`, no account). The release workflow runs on a GitHub-hosted runner and creates the GitHub release only when `pnpm release` hasn't.
- The `dist/` manifest check requires every entry point and refuses a Workers entry that imports Node-only code (`node:`, `@libsql/client`, `pg`, `@vercel/functions`). A test fails when a SQLite migration has no Postgres migration with the same number.
- The landing page and docs deploy as the `cherami` Worker; the build fails in Workers Builds when `SITE_ORIGIN` is missing. The docs header's "Docs" label sits on the Cher Ami name's baseline.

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
