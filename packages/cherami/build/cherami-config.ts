import { readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import { runnerImport, type Plugin } from "vite";
import { resolveConfig } from "../src/config/resolve.ts";
import type { BoardConfig, CheramiConfig } from "../src/config/types.ts";

const VIRTUAL_ID = "virtual:cherami/board-config";
const RESOLVED_ID = `\0${VIRTUAL_ID}`;
const BRAND_PREFIX = "/brand/";

const isUrl = (path: string) => /^(https?:)?\/\//.test(path) || path.startsWith("data:");

/**
 * Reads the host's cherami.config.ts at build time and:
 * - exposes the resolved board config to the Worker as `virtual:cherami/board-config`
 *   (read only by the Worker's config loader, src/worker/board.ts),
 * - copies local brand assets (logo, favicon, theme.css, custom CSS) to /brand/.
 *
 * The config path comes from the CHERAMI_CONFIG environment variable, or `configPath`.
 */
export function cheramiConfig(options: { configPath: string }): Plugin {
  const configPath = resolve(process.env.CHERAMI_CONFIG ?? options.configPath);
  const configDir = dirname(configPath);
  let assets = new Map<string, string>(); // public URL -> absolute file path
  let board: BoardConfig | undefined;

  const assetUrl = (path: string) => {
    if (isUrl(path)) return path;
    const file = isAbsolute(path) ? path : resolve(configDir, path);
    const url = `${BRAND_PREFIX}${basename(file)}`;
    const existing = assets.get(url);
    if (existing && existing !== file) {
      throw new Error(`cherami: two brand assets share the file name ${basename(file)}`);
    }
    assets.set(url, file);
    return url;
  };

  async function load() {
    assets = new Map();
    const { module } = await runnerImport<{ default: CheramiConfig }>(configPath);
    board = resolveConfig(module.default, assetUrl);
    return board;
  }

  return {
    name: "cherami-config",
    async buildStart() {
      await load();
      this.addWatchFile(configPath);
    },
    resolveId(id) {
      return id === VIRTUAL_ID ? RESOLVED_ID : undefined;
    },
    async load(id) {
      if (id !== RESOLVED_ID) return undefined;
      return `export default ${JSON.stringify(board ?? (await load()))};`;
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!board) await load();
        const file = assets.get(req.url?.split("?")[0] ?? "");
        if (!file) return next();
        res.setHeader("content-type", contentType(file));
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      if (this.environment.name !== "client") return;
      for (const [url, file] of assets) {
        this.emitFile({ type: "asset", fileName: url.slice(1), source: readFileSync(file) });
      }
    },
  };
}

function contentType(file: string) {
  if (file.endsWith(".css")) return "text/css; charset=utf-8";
  if (file.endsWith(".svg")) return "image/svg+xml";
  if (file.endsWith(".png")) return "image/png";
  if (file.endsWith(".ico")) return "image/x-icon";
  if (file.endsWith(".woff2")) return "font/woff2";
  return "application/octet-stream";
}
