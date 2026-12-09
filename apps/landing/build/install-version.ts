// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import cherami from "cherami/package.json" with { type: "json" };

/** A release install spec in the docs, such as `github:woostack-labs/cherami#v0.1.0`. */
const INSTALL_SPEC = /github:woostack-labs\/cherami#v\d+\.\d+\.\d+/g;

/** The docs' install lines name the current release, read from the package like the landing page. */
export const withCurrentVersion = (text: string) =>
  text.replace(INSTALL_SPEC, `github:woostack-labs/cherami#v${cherami.version}`);

type Literal = { type: string; value: string; lang?: string | null; meta?: string | null };
type Context = { replaceNode: (node: Literal, next: Literal) => void };

const rewrite = (node: Literal, ctx: Context) => {
  const value = withCurrentVersion(node.value);
  if (value !== node.value) ctx.replaceNode(node, { ...node, value });
};

/**
 * An MDX (mdast) plugin for Fumadocs: rewrites every release install spec in code to the
 * package's version, so a release only bumps `version` and the docs follow.
 */
export const installVersion = () => ({ name: "cherami-install-version", code: rewrite, inlineCode: rewrite });
