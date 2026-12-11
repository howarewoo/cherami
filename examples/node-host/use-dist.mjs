// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// In this repository only: runs the example against the built package in ../../dist (from
// `pnpm build:package`), the files a host installs. In your own project, leave this out: import
// `cherami` and run `cherami build` and `cherami migrate` from your installed package.
import { register } from "node:module";

register(
  `data:text/javascript,${encodeURIComponent(`
    const dist = ${JSON.stringify(new URL("../../dist/lib/", import.meta.url).href)};
    const example = ${JSON.stringify(new URL("./", import.meta.url).href)};
    export async function resolve(specifier, context, next) {
      const entry = /^cherami(?:\\/(host|config|node|testing|s3))?$/.exec(specifier);
      if (entry) return { url: dist + (entry[1] ?? "index") + ".js", shortCircuit: true };
      // The package's own imports (@libsql/client, pg, aws4fetch) come from this example's dependencies.
      if (context.parentURL?.startsWith(dist) && !specifier.startsWith(".") && !specifier.startsWith("node:")) {
        return next(specifier, { ...context, parentURL: example });
      }
      return next(specifier, context);
    }
  `)}`,
);
