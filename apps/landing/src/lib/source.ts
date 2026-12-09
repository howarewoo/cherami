// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { toFumadocsSource } from "@fumadocs/astro/source";
import { getCollection } from "astro:content";
import { loader } from "fumadocs-core/source";
import { docsUrl } from "./docs-url";

export const source = loader({
  source: toFumadocsSource(await getCollection("docs"), await getCollection("meta")),
  baseUrl: "/docs",
  // Page URLs in the sidebar, pager and search keep the canonical trailing slash, so following
  // them never redirects (scripts/assemble.ts fails the build on an unslashed link). Fumadocs
  // strips the slash from a `url` option, so this plugin replaces the resolved function after it.
  plugins: [{ name: "trailing-slash", enforce: "post", config: (config) => ({ ...config, url: docsUrl }) }],
});
