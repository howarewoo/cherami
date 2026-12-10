# Cher Ami's feedback board

Cher Ami's own feedback board, at https://feedback.cher-ami.workers.dev: ideas and requests for Cher Ami, and where each one stands. Bugs go to [GitHub issues](https://github.com/woostack-labs/cherami/issues), as the board's intro and the note on its New post sheet say.

It's an ordinary Cher Ami host. It started as the output of `cherami init` (the first commit that added this folder), and it runs a **release tag** of the library, `github:woostack-labs/cherami#vX.Y.Z`, not the workspace's `packages/cherami`. People sign in with GitHub, through a route in the board's own Worker.

| File                                   | What it is                                                                                                                                                                                                     |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cherami.config.ts`                    | The board: its address, name, brand, wording, and sign-in. `host.name: "GitHub"` makes the sign-in labels read "Sign in with GitHub". The admin is listed by numeric GitHub ID, because logins can be renamed. |
| `src/worker.ts`                        | The Worker: `/auth/github` and `/auth/github/callback` go to the sign-in route, everything else to the board.                                                                                                  |
| `src/github.ts`                        | Sign-in with GitHub (below), and its two error pages.                                                                                                                                                          |
| `logo.svg`, `logo-dark.svg`            | The pigeon from the landing's wordmark, in the theme's light and dark text colours (an `<img>` SVG can't follow `currentColor`).                                                                               |
| `favicon.svg`                          | The landing's favicon.                                                                                                                                                                                         |
| `theme.css`                            | Empty: Cher Ami's look is the default theme, the same as the landing's.                                                                                                                                        |
| `custom.css`, `github-mark.svg`        | The GitHub mark on the "Sign in with GitHub" button, in place of the logo.                                                                                                                                     |
| `wrangler.jsonc`                       | The `feedback` Worker in Cher Ami's account, its D1 database, and `workers_dev: true` for the address. Preview URLs are off.                                                                                   |
| `dev/worker.ts`                        | `pnpm dev` only: the board on localhost with a stand-in for GitHub. Never deployed.                                                                                                                            |
| `test/`                                | The sign-in route's tests, with GitHub stubbed.                                                                                                                                                                |
| `../../.github/workflows/feedback.yml` | The deploy.                                                                                                                                                                                                    |

## Sign-in with GitHub

The board's `host.signInUrl` is `/auth/github` on the board itself. That route is `signInHandler` from `cherami/host`:

1. Someone presses **Sign in with GitHub**. The board opens `/auth/github?return_to=<this page>`. The route checks `return_to` (it must be a page on the board, with the board's sign-in state) and answers 400 to anything else.
2. The route sends them to GitHub's authorize page with a random `state` and a PKCE challenge (S256), and asks for no scopes. The state, the PKCE verifier and the route's own address wait in a signed, HttpOnly `__Host-cherami_oauth` cookie for 10 minutes.
3. GitHub sends them back to `/auth/github/callback`. The callback checks the cookie's signature and expiry, compares the state, and clears the cookie. Then it swaps the code for a token, reads `{ id, login }` from `api.github.com/user`, and forgets the token.
4. It sends them back to `/auth/github` with a 60-second signed `__Host-cherami_github` cookie holding only the ID and login. The route mints the board's handoff token for `{ id: "<numeric ID>", name: "<login>" }`, clears the cookie, and redirects to the board, which signs them in.

| Case                                                    | Answer                                                     |
| ------------------------------------------------------- | ---------------------------------------------------------- |
| Cancelled at GitHub                                     | Back to the board, signed out                              |
| A missing, expired or tampered cookie, or a wrong state | 400, "That sign-in expired", with a link back to the board |
| GitHub's token or `/user` call fails                    | 502, "Couldn't sign you in with GitHub right now"          |
| A secret isn't set on the Worker                        | 500, the same page, and the log names the missing secret   |
| Not GET or HEAD                                         | 405                                                        |

Both cookies are signed with keys derived from `CHERAMI_SECRET`, so the route needs no secret of its own beyond the OAuth app's. Every answer is `no-store`. The board's own **Sign out** ends the board session; it doesn't sign anyone out of github.com, and signing in again goes back through GitHub, which skips its consent screen after the first time.

## Develop

From the repository root, the first time, give the local board a secret (`.dev.vars` is git-ignored):

```sh
echo "CHERAMI_SECRET=$(openssl rand -base64 32)" > apps/feedback/.dev.vars
```

Then:

```sh
pnpm --filter cherami-feedback dev          # http://localhost:8787
pnpm --filter cherami-feedback test         # the sign-in route, with GitHub stubbed
pnpm --filter cherami-feedback typecheck
pnpm --filter cherami-feedback build:check  # cherami build, then wrangler deploy --dry-run (no login)
```

`pnpm dev` applies the migrations to a local database and serves the board at http://localhost:8787 with `dev/worker.ts`. Sign-in goes to a stand-in for GitHub, where you pick who to be: `local-admin` (the board's admin locally), `visitor`, or a 39-character login. You can also cancel, or make GitHub fail or the sign-in expire to see the error pages. No OAuth app is needed. The root `pnpm dev` leaves this board out.

## Resources

All in Cher Ami's Cloudflare account, `9476449d5c78b13237a8bac6fe9d3455`:

| What               | Name                                                         | Notes                                                                             |
| ------------------ | ------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| Worker             | `feedback`                                                   | At https://feedback.cher-ami.workers.dev. No R2, no custom domain.                |
| D1 database        | `feedback` (`c8b39a56-08ab-4111-b267-552dfdc252ee`)          | Its schema is the pinned tag's migrations.                                        |
| Worker secrets     | `CHERAMI_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | Set once; deploys keep them.                                                      |
| GitHub environment | `feedback`                                                   | Required reviewer, `main` only. Holds `CLOUDFLARE_API_TOKEN`.                     |
| GitHub OAuth app   | `Cher Ami`, under woostack-labs                              | Callback `https://feedback.cher-ami.workers.dev/auth/github/callback`, no scopes. |

No secret is ever in the repository. The Worker has no plain vars.

## Set up (once, before the first deploy)

In this order:

1. **Create the OAuth app.** On GitHub, under woostack-labs: **Settings** > **Developer settings** > **OAuth Apps** > **New OAuth app**. Name it `Cher Ami`, set the homepage URL to `https://feedback.cher-ami.workers.dev` and the authorization callback URL to `https://feedback.cher-ami.workers.dev/auth/github/callback`. Leave **Enable Device Flow** off. Then **Generate a new client secret**.
2. **Set the three Worker secrets.** In Cloudflare: **Workers & Pages** > `feedback` > **Settings** > **Variables and Secrets** > **Add**, each of type **Secret**:
   - `GITHUB_CLIENT_ID`: the OAuth app's client ID.
   - `GITHUB_CLIENT_SECRET`: the client secret from step 1.
   - `CHERAMI_SECRET`: a new random value, from `openssl rand -base64 32`.

   Or with Wrangler, logged in to Cher Ami's account: `pnpm --filter cherami-feedback exec wrangler secret put <NAME>` for each.

3. **Create the deploy token.** In Cloudflare: **My Profile** > **API Tokens** > **Create Token**, from the **Edit Cloudflare Workers** template. Limit **Account Resources** to Cher Ami's account and **Zone Resources** to none, and add the permission **Account** · **D1** · **Edit**. Save it in GitHub: **cherami** > **Settings** > **Environments** > `feedback` > **Add environment secret**, named `CLOUDFLARE_API_TOKEN`.
4. **Approve the first deploy.** Merging the pull request that added this folder starts the workflow, which waits for approval. In GitHub: **Actions** > **Feedback board** > the run > **Review deployments** > tick `feedback` > **Approve and deploy**.
5. **Check it live.** Open the board, sign in with GitHub, post, and vote. As the admin, change a post's status and hide a post. The workflow's last step, `cherami check`, should show no failures.

## Deploy

`.github/workflows/feedback.yml` deploys the board. It runs on a push to `main` that changes `apps/feedback/**` or the workflow itself, and by hand (**Actions** > **Feedback board** > **Run workflow**). It never runs for pull requests.

1. **Check the release pin** (no secrets). The `cherami` dependency must be exactly `github:woostack-labs/cherami#vX.Y.Z`, and the commit in `pnpm-lock.yaml` must be that tag's commit, as `git ls-remote` reports it. Anything else fails the run before it asks for approval.
2. **Deploy the board**, in the `feedback` environment, after a required reviewer approves. `pnpm --filter cherami-feedback run deploy` applies the tag's D1 migrations to the real database and stops there if they fail. Then `wrangler deploy` runs `cherami build` and uploads the Worker. Its secrets stay as they are.
3. **Check the live board** with `cherami check https://feedback.cher-ami.workers.dev`, read-only. The step "the signed-out redirect keeps the return URL" reports **skip**: the route keeps `return_to` in its cookie, not in GitHub's address. Only failures fail the run. To test a full sign-in round trip as well, run it yourself with the secret: `CHERAMI_SECRET=… pnpm --filter cherami-feedback exec cherami check https://feedback.cher-ami.workers.dev`.

The deploy fires when the board's pin (or its own files) changes on `main`, not when a tag is pushed. A release tag's own commit can't pin itself (the lockfile would have to hold the commit it's in), so the board moves to each release in a bump pull request, where CI tests the exact combination that will ship.

The board runs on Workers Free, which allows 10 ms of CPU per request. If it starts answering with error 1102, move the account to Workers Paid.

## After each release

Bump the board to the new tag as soon as the release is out:

```sh
cd apps/feedback
pnpm exec cherami upgrade   # moves the pin to the newest release and prints the changelog since the last one
cd ../..
pnpm --filter cherami-feedback typecheck
pnpm --filter cherami-feedback test
pnpm --filter cherami-feedback build:check
```

Read the changelog it prints for breaking changes and new settings, and adjust `cherami.config.ts` if needed. Open a pull request titled `chore(feedback): upgrade the board to vX.Y.Z`. After it merges, approve the deploy (**Review deployments**, as in step 4 above).

## Roll back

- **Fastest:** in Cloudflare, **Workers & Pages** > `feedback` > **Deployments**, pick the previous version and **Rollback**. It's instant and doesn't touch the database. Then revert the bump on `main`, so the next deploy doesn't bring it back. Reverting deploys the previous tag again after approval.
- **Migrations only go forward.** If the release you're leaving added a D1 migration (its changelog says so), the previous version runs on the newer schema. Check the changelog before rolling back past it; if the older version can't run on the newer schema, fix forward with a new release instead.
