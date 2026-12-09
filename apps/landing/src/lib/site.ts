// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
/**
 * Search engines may index the site. Off until the first release: every page sends noindex (a meta
 * tag here and an X-Robots-Tag header from the Worker, worker/index.ts), and there's no sitemap.
 */
export const INDEXABLE = false;

import cherami from "cherami/package.json" with { type: "json" };

export const SITE_NAME = "Cher Ami";
export const REPO_URL = "https://github.com/woostack-labs/cherami";
/** Cher Ami's own feedback board (apps/feedback): ideas and requests. Bugs go to the repo's issues. */
export const FEEDBACK_URL = "https://feedback.cher-ami.workers.dev";

/** How a project installs the current release: a git tag, never npm. Follows the package's version. */
export const INSTALL_COMMAND = `pnpm add github:woostack-labs/cherami#v${cherami.version}`;
