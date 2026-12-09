// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { isAbsolute, resolve } from "node:path";
import { brandFiles, brandUrl } from "../config/resolve.ts";
import type { CheramiConfig } from "../config/types.ts";

/**
 * The local brand files a config serves, as public URL -> absolute file path. Paths are relative
 * to the config's folder. Two different files can't share a name, because both would be served
 * from the same /brand/ URL.
 */
export function brandAssets(config: CheramiConfig, configDir: string): Map<string, string> {
  const assets = new Map<string, string>();
  for (const path of brandFiles(config)) {
    const file = isAbsolute(path) ? path : resolve(configDir, path);
    const url = brandUrl(path);
    const existing = assets.get(url);
    if (existing && existing !== file) {
      throw new Error(`cherami: two brand files share the name ${url.slice("/brand/".length)}`);
    }
    assets.set(url, file);
  }
  return assets;
}
