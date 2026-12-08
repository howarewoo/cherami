// In this repository only: what the example hosts' smoke tests share to run one board at two
// locations, changing only its `url` and its route: its own host, and a path of an existing site.
// At a path, nothing may reach the root of the host. `strayUrls` reads a page for root URLs, and
// `crawl` loads the board in headless Chrome through a proxy that records every request it makes.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, request as forward } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The two locations every smoke test runs the board at. */
export const LOCATIONS = ["https://feedback.example.test", "https://example.test/feedback"] as const;

/** The location's origin and base path ("" at the root of a host), as the board reads its `url`. */
export function parseUrl(url: string) {
  const { origin, pathname } = new URL(url);
  return { url, origin, basePath: pathname.replace(/\/+$/, "") };
}

/** The URLs in a page's src and href attributes that start at the root of the host but aren't under the board. */
export function strayUrls(html: string, basePath: string): string[] {
  const urls = [...html.matchAll(/\s(?:src|href)="([^"]*)"/g)].map((match) => match[1]!);
  return urls.filter((url) => !/^[a-z]+:|^#/i.test(url) && !url.startsWith(`${basePath}/`));
}

function chrome(): string {
  const found = [
    process.env.CHROME_PATH,
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find((path) => path && existsSync(path));
  if (!found) throw new Error("smoke: no Chrome to load the board in; set CHROME_PATH");
  return found;
}

/**
 * Loads `path` from `upstream` (http://localhost:<port>) in headless Chrome, through a proxy that
 * records the path of every request the page makes: the page, its files, its API calls and its
 * images. Resolves to those paths and the rendered page.
 */
export async function crawl(upstream: string, path: string): Promise<{ paths: string[]; dom: string }> {
  const target = new URL(upstream);
  const paths: string[] = [];
  const proxy = createServer((req, res) => {
    paths.push(new URL(req.url ?? "/", "http://proxy").pathname);
    const out = forward(
      { host: target.hostname, port: target.port, method: req.method, path: req.url, headers: req.headers },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      },
    );
    out.on("error", () => res.writeHead(502).end());
    req.pipe(out);
  });
  await new Promise<void>((done) => proxy.listen(0, "127.0.0.1", done));
  const profile = mkdtempSync(join(tmpdir(), "cherami-smoke-chrome-"));
  try {
    const { port } = proxy.address() as AddressInfo;
    // Asynchronously: the proxy answering Chrome runs in this process.
    const dom = await run(chrome(), [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--no-first-run",
      "--no-default-browser-check",
      `--user-data-dir=${profile}`,
      "--virtual-time-budget=15000",
      "--dump-dom",
      `http://127.0.0.1:${port}${path}`,
    ]);
    return { paths, dom };
  } finally {
    proxy.close();
    proxy.closeAllConnections();
    rmSync(profile, { recursive: true, force: true });
  }
}

/** Runs a command to its end, resolving to what it printed. */
function run(command: string, args: string[]): Promise<string> {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (out += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (err += chunk));
    const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.on("error", fail);
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) done(out);
      else fail(new Error(`smoke: Chrome exited with ${code}: ${err.slice(-2000)}`));
    });
  });
}

/** Whether a page path is the board's: its base path or under it. */
export const onBoard = (path: string, basePath: string) =>
  basePath === "" || path === basePath || path.startsWith(`${basePath}/`);

/** Checks a board's first page in a browser: it renders `expect`, and asks nothing outside the board. */
export async function checkInBrowser(
  check: (condition: unknown, message: string) => void,
  upstream: string,
  basePath: string,
  expect: string,
) {
  const { paths, dom } = await crawl(upstream, `${basePath}/`);
  check(dom.includes(expect), `the board renders in Chrome at ${basePath}/ and lists "${expect}"`);
  check(
    paths.some((path) => path.startsWith(`${basePath}/assets/`)) && paths.some((path) => path.includes("/api/posts")),
    `Chrome loaded its files and its API under ${basePath}/ (${paths.length} requests)`,
  );
  const stray = paths.filter((path) => !onBoard(path, basePath));
  check(stray.length === 0, `no request left the board's path${stray.length ? `: ${stray.join(", ")}` : ""}`);
}
