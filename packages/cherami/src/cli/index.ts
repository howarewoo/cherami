#!/usr/bin/env node
// The `cherami` command, installed with the package:
//   cherami build [--config cherami.config.ts] [--out dist/client]
//   cherami theme <tokens.json…> --map <mapping.json> [--out theme.css]
import { readFile, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { buildBoard } from "./build.ts";
import { buildTheme, contractProperties } from "./theme.ts";

// In the package, this file is dist/lib/cli.js beside dist/client and dist/theme.
const packageFile = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));

const USAGE = `Usage:
  cherami build [--config cherami.config.ts] [--out dist/client]
      Copies the prebuilt board UI and your brand files into --out, for Wrangler's assets.
  cherami theme <tokens.json…> --map <mapping.json> [--out theme.css]
      Writes theme.css from W3C Design Tokens and a mapping of --ca-* properties to tokens.`;

async function main(argv: string[]) {
  const [command, ...rest] = argv;
  if (command === "build") {
    const { values } = parseArgs({
      args: rest,
      options: {
        config: { type: "string", default: "cherami.config.ts" },
        out: { type: "string", default: "dist/client" },
      },
    });
    const result = await buildBoard({
      configPath: resolve(values.config),
      outDir: resolve(values.out),
      clientDir: packageFile("client"),
    });
    console.log(`cherami: board UI and ${result.files.length} brand file(s) written to ${values.out}`);
    return;
  }
  if (command === "theme") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: { map: { type: "string" }, out: { type: "string" } },
    });
    if (!values.map || positionals.length === 0)
      throw new Error(`cherami theme needs token files and --map\n\n${USAGE}`);
    const readJson = async (path: string) => JSON.parse(await readFile(resolve(path), "utf8")) as unknown;
    const css = buildTheme({
      tokens: (await Promise.all(positionals.map(readJson))) as Record<string, never>[],
      mapping: await readJson(values.map),
      contract: contractProperties(await readFile(packageFile("theme/contract.css"), "utf8")),
      sources: [...positionals, values.map].map((path) => basename(path)),
    });
    if (values.out) {
      await writeFile(resolve(values.out), css);
      console.log(`cherami: wrote ${values.out}`);
    } else {
      process.stdout.write(css);
    }
    return;
  }
  console.log(USAGE);
  if (command !== "help" && command !== "--help" && command !== "-h") process.exitCode = 1;
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
