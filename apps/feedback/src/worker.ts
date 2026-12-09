// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { createWorker, type Env } from "cherami";
import type { CheramiConfig } from "cherami/config";
import config from "../cherami.config";
import { githubSignIn, type GitHubEnv, type GitHubOptions } from "./github";

export type FeedbackEnv = Env & GitHubEnv;

/** The board, with sign-in with GitHub on /auth/github and /auth/github/callback. */
export function feedbackWorker(
  boardConfig: CheramiConfig,
  options: Omit<GitHubOptions, "config"> = {},
): ExportedHandler<FeedbackEnv> {
  const board = createWorker(boardConfig);
  const github = githubSignIn({ ...options, config: boardConfig });
  return {
    async fetch(request, env, context) {
      return (await github(request, env)) ?? board.fetch!(request, env, context);
    },
  };
}

export default feedbackWorker(config);
