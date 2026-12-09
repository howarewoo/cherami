// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// In this repository only: serves `vercel build` output (.vercel/output) on localhost the way
// Vercel routes it, for the smoke test, with no Vercel account:
//   node serve-output.ts [port]        (8792 by default; DATABASE_URL as for the function)
// It follows the routes in .vercel/output/config.json (the subset this example's vercel.json
// produces, and refuses anything else), with the `hit` phase after a static file or a function
// (see respond), serves static files with only the headers those routes set, and runs the built
// function's `fetch` with Vercel's forwarded headers and a `waitUntil`.
import { readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

interface Route {
  src?: string;
  dest?: string;
  headers?: Record<string, string>;
  continue?: boolean;
  status?: number;
  check?: boolean;
  handle?: string;
}

const output = new URL(".vercel/output/", import.meta.url).pathname;
const config = JSON.parse(readFileSync(join(output, "config.json"), "utf8")) as { version: number; routes: Route[] };
if (config.version !== 3) throw new Error(`serve-output: Build Output API version ${config.version}`);

// Routes before the first `handle`, then each phase's routes under its name.
const phases = new Map<string, Route[]>([["", []]]);
let phase = "";
for (const route of config.routes) {
  if (route.handle) phases.set((phase = route.handle), []);
  else {
    const unknown = Object.keys(route).filter(
      (key) => !["src", "dest", "headers", "continue", "status", "check"].includes(key),
    );
    if (unknown.length > 0) throw new Error(`serve-output: unsupported route field ${unknown.join(", ")}`);
    phases.get(phase)!.push(route);
  }
}

/** Runs a phase's routes: the headers they add, and the destination or status that ends it. */
function run(name: string, path: string, headers: Headers) {
  for (const route of phases.get(name) ?? []) {
    if (!route.src || !new RegExp(route.src).test(path)) continue;
    for (const [key, value] of Object.entries(route.headers ?? {})) headers.set(key, value);
    if (route.continue) continue;
    if (route.dest || route.status) return { dest: route.dest, status: route.status };
  }
  return null;
}

const staticFile = (path: string) => {
  try {
    const file = join(output, "static", decodeURIComponent(path));
    return statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
};

// The built functions, loaded on first use, as Vercel's Node.js runtime does: the handler's
// default export's fetch. Vercel's request context gives @vercel/functions its waitUntil.
(globalThis as Record<symbol, unknown>)[Symbol.for("@vercel/request-context")] = {
  get: () => ({
    // The smoke test counts these lines.
    waitUntil: (promise: Promise<unknown>) => {
      console.log("serve-output: waitUntil");
      void promise.finally(() => console.log("serve-output: waitUntil settled"));
    },
  }),
};
const functions = new Map<string, Promise<{ fetch(request: Request): Promise<Response> }>>();
function fn(dest: string) {
  const dir = join(output, "functions", `${dest}.func`);
  try {
    statSync(dir);
  } catch {
    return null;
  }
  if (!functions.has(dest)) {
    const vc = JSON.parse(readFileSync(join(dir, ".vc-config.json"), "utf8")) as {
      handler: string;
      launcherType: string;
    };
    if (vc.launcherType !== "Nodejs") throw new Error(`serve-output: ${dest} isn't a Node.js function`);
    functions.set(
      dest,
      import(pathToFileURL(join(dir, vc.handler)).href).then((module: { default: { fetch: never } }) => module.default),
    );
  }
  return functions.get(dest)!;
}

/**
 * Routes a request as Vercel's router does (vercel dev's, which documents production): the routes
 * before `filesystem`, then the filesystem, then the `filesystem` phase's routes. Whatever matches
 * a static file or a function, by the request's path or a route's destination, enters the `hit`
 * phase, matched against that path or destination: so a `hit` route can land on a function's
 * response too. Route headers then replace the response's own, the strictest reading, so a `hit`
 * rule too broad for the function's no-store or no-cache fails the smoke test.
 */
async function respond(request: Request, clientIp: string): Promise<Response> {
  const { pathname } = new URL(request.url);
  const headers = new Headers();
  let target = run("", pathname, headers);
  const file = target ? null : staticFile(pathname);
  if (!target && !file) target = run("filesystem", pathname, headers);
  if (target?.status) return new Response(null, { status: target.status, headers });
  const handler = target?.dest ? fn(target.dest) : null;
  if (!file && !handler) return new Response("Not found", { status: 404 });
  run("hit", target?.dest ?? pathname, headers);

  let response: Response;
  if (file) {
    const body = readFileSync(file);
    response = new Response(request.method === "HEAD" ? null : body, {
      headers: { "content-length": String(body.byteLength) },
    });
  } else {
    // The function sees the request as sent, with the headers Vercel adds.
    const forwarded = new Headers(request.headers);
    forwarded.set("x-real-ip", clientIp);
    forwarded.set("x-forwarded-for", clientIp);
    response = await (await handler!).fetch(new Request(request, { headers: forwarded }));
  }
  for (const [key, value] of headers) response.headers.set(key, value);
  return response;
}

const port = Number(process.argv[2] ?? 8792);
const server = createServer(async (req, res) => {
  try {
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.concat(await req.toArray());
    const request = new Request(`http://localhost:${port}${req.url}`, {
      method: req.method!,
      headers: Object.entries(req.headers).flatMap(([key, value]) =>
        value === undefined ? [] : (Array.isArray(value) ? value : [value]).map((v) => [key, v] as [string, string]),
      ),
      ...(body ? { body } : {}),
      redirect: "manual",
    });
    const response = await respond(request, req.socket.remoteAddress ?? "127.0.0.1");
    const cookies = response.headers.getSetCookie();
    const headers: Record<string, string | string[]> = Object.fromEntries(response.headers);
    if (cookies.length > 0) headers["set-cookie"] = cookies;
    res.writeHead(response.status, headers);
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error("serve-output:", error);
    res.writeHead(500).end();
  }
});
server.listen(port, "localhost", () => console.log(`serve-output: .vercel/output on http://localhost:${port}`));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => server.close(() => process.exit(0)));
