// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { cp, mkdir, rm, stat } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { brandUrl, resolveConfig } from "../config/resolve.ts";
import type { CheramiConfig } from "../config/types.ts";
import { brandAssets } from "./brand-assets.ts";

/** Loads a host's cherami.config.ts (or .js/.mjs). TypeScript needs Node 22.18 or later. */
export async function loadConfig(configPath: string): Promise<CheramiConfig> {
  let module: { default?: CheramiConfig };
  try {
    module = (await import(pathToFileURL(configPath).href)) as { default?: CheramiConfig };
  } catch (error) {
    if (configPath.endsWith(".ts") && error instanceof Error && /Unknown file extension|strip/i.test(error.message)) {
      throw new Error(`cherami: can't load ${configPath}: TypeScript configs need Node 22.18 or later`, {
        cause: error,
      });
    }
    throw error;
  }
  if (!module.default)
    throw new Error(`cherami: ${configPath} has no default export (export default defineConfig({…}))`);
  return module.default;
}

/**
 * Assembles the board's static files for Wrangler: the package's prebuilt UI, plus the host's
 * brand files (logo, favicon, theme, custom CSS and `files`) under brand/. Checks the config too,
 * so a mistake fails the build rather than the deploy.
 */
export async function buildBoard(options: { configPath: string; outDir: string; clientDir: string }) {
  const { configPath, outDir, clientDir } = options;
  const config = await loadConfig(configPath);
  resolveConfig(config, brandUrl);
  const assets = brandAssets(config, dirname(configPath));
  for (const file of assets.values()) {
    const found = await stat(file).catch(() => null);
    if (!found?.isFile()) throw new Error(`cherami: brand file not found: ${relative(dirname(configPath), file)}`);
  }
  await rm(outDir, { recursive: true, force: true });
  await cp(clientDir, outDir, { recursive: true });
  await mkdir(join(outDir, "brand"), { recursive: true });
  for (const [url, file] of assets) await cp(file, join(outDir, url));
  return { files: [...assets.keys()], outDir: resolve(outDir) };
}
