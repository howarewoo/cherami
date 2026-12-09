// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// `pnpm dev`: the board at http://localhost:8787 with a stand-in for GitHub, so sign-in, posting,
// voting and moderating all work locally with no OAuth app. Never deployed: wrangler deploy uses
// src/worker.ts. The stand-in's sign-in page lets you pick who to be, or cancel, or make GitHub fail.
import config from "../cherami.config";
import { feedbackWorker, type FeedbackEnv } from "../src/worker";

const URL_HERE = "http://localhost:8787";
const GITHUB = `${URL_HERE}/dev/github`;
/** The stand-in's people: local-admin is the board's admin here. */
const PEOPLE: Record<string, { id: number; login: string }> = {
  admin: { id: 1, login: "local-admin" },
  visitor: { id: 2, login: "visitor" },
  // GitHub's longest login, 39 characters.
  long: { id: 3, login: "maximiliana-featherstonehaugh-wolstenho" },
};

/** Answers the board's calls to GitHub's token endpoint and API. */
async function fakeGitHub(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.pathname === "/dev/github/login/oauth/access_token") {
    const code = new URLSearchParams(await request.text()).get("code") ?? "";
    return Response.json(PEOPLE[code] ? { access_token: `dev-${code}` } : { error: "bad_verification_code" });
  }
  if (url.pathname === "/dev/github/user") {
    const person = PEOPLE[request.headers.get("authorization")?.replace("Bearer dev-", "") ?? ""];
    return person ? Response.json(person) : Response.json({ message: "Bad credentials" }, { status: 401 });
  }
  return new Response("Not found", { status: 404 });
}

/** The stand-in for GitHub's authorize page. */
function authorizePage(url: URL): Response {
  const back = (query: Record<string, string>) => {
    const target = new URL(url.searchParams.get("redirect_uri")!);
    target.search = new URLSearchParams(query).toString();
    return target.href;
  };
  const state = url.searchParams.get("state") ?? "";
  const links = [
    ["Sign in as local-admin (admin)", back({ code: "admin", state })],
    ["Sign in as visitor", back({ code: "visitor", state })],
    ["Sign in with a 39-character login", back({ code: "long", state })],
    ["Cancel", back({ error: "access_denied", state })],
    ["GitHub fails (502)", back({ code: "broken", state })],
    ["Expired sign-in (400)", back({ code: "admin", state: "wrong" })],
  ];
  const items = links.map(([label, href]) => `<li><a href="${href!.replace(/&/g, "&amp;")}">${label}</a></li>`);
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>Stand-in GitHub</title><h1>Stand-in GitHub</h1><ul>${items.join("")}</ul>`,
    { headers: { "content-type": "text/html; charset=utf-8" } },
  );
}

const worker = feedbackWorker(
  {
    ...config,
    url: URL_HERE,
    host: { ...config.host!, signInUrl: `${URL_HERE}/auth/github?return_to={returnTo}`, adminUserIds: ["1"] },
  },
  { github: { web: GITHUB, api: GITHUB }, fetch: fakeGitHub },
);

export default {
  fetch(request, env, context) {
    const url = new URL(request.url);
    if (url.pathname === "/dev/github/login/oauth/authorize") return authorizePage(url);
    return worker.fetch!(request, { GITHUB_CLIENT_ID: "dev", GITHUB_CLIENT_SECRET: "dev", ...env }, context);
  },
} satisfies ExportedHandler<FeedbackEnv>;
