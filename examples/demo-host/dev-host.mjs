// A stand-in for the Lantern app, for local development only. Its sign-in route is cherami/host's
// signInHandler, with the secret it shares with the board (dev-secret.mjs), the way a real host's
// server would do it:
//   GET  /sign-in?return_to=…  the board's host.signInUrl: signInHandler checks return_to, sends
//                              someone signed out to /login and back, and mints the token. Asked
//                              "don't prompt" (&prompt=none, the board's automatic sign-in), it sends
//                              someone signed out straight back with "not signed in" instead
//   GET  /login?next=…         Lantern's own sign-in: pick who to be
//   POST /login                signs in to Lantern for 30 seconds, then goes back to `next`
// The short Lantern session means each sign-in from the board asks who to be again.
// Root `pnpm dev` runs it with the board; alone, `pnpm --filter cherami-demo-host dev`.
import { createServer } from "node:http";
import { signInHandler } from "cherami/host";
import { devSecret } from "./dev-secret.mjs";

const PORT = 5174;
const APP = `http://localhost:${PORT}`;
const BOARD = process.env.CHERAMI_ORIGIN ?? "http://localhost:5173"; // the board's `origin`

const USERS = [
  { id: "lantern-maya", name: "Maya R." },
  { id: "lantern-jonas", name: "Jonas P." },
  { id: "lantern-admin", name: "Ada Admin" }, // in the example config's adminUserIds
];

const escape = (text) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const signedInAs = (request) => {
  const id = /(?:^|;\s*)lantern_user=([\w-]+)/.exec(request.headers.get("cookie") ?? "")?.[1];
  return USERS.find((user) => user.id === id) ?? null;
};
// Lantern's own redirects stay on Lantern: `next` must be one of its URLs.
const onLantern = (value) => (value && URL.canParse(value) && new URL(value).origin === APP ? value : null);

const feedbackSignIn = signInHandler({
  boardOrigin: BOARD,
  secret: process.env.CHERAMI_SECRET ?? devSecret(),
  getUser: signedInAs,
  signIn: (_request, returnHere) => Response.redirect(`${APP}/login?next=${encodeURIComponent(returnHere)}`, 303),
});

function loginPage(next) {
  const options = USERS.map(
    (u, i) =>
      `<label><input type="radio" name="id" value="${u.id}" ${i === 0 ? "checked" : ""}> ${escape(u.name)}</label>`,
  ).join("<br>");
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Lantern: sign in</title>
<body style="font: 16px system-ui; max-width: 28rem; margin: 3rem auto; padding: 0 1rem">
<h1>Lantern (dev stand-in)</h1>
<p>Sign in as:</p>
<form method="post" action="/login">${options}
<input type="hidden" name="next" value="${escape(next)}">
<p><button>Sign in and go back to feedback</button></p></form>`;
}

async function lantern(request) {
  const url = new URL(request.url);
  if (url.pathname === "/sign-in") return feedbackSignIn(request);
  if (url.pathname === "/login" && request.method === "GET") {
    const next = onLantern(url.searchParams.get("next"));
    if (!next) return new Response("next must be a Lantern URL", { status: 400 });
    return new Response(loginPage(next), { headers: { "content-type": "text/html; charset=utf-8" } });
  }
  if (url.pathname === "/login" && request.method === "POST") {
    const form = new URLSearchParams(await request.text());
    const user = USERS.find((u) => u.id === form.get("id")) ?? USERS[0];
    const next = onLantern(form.get("next"));
    if (!next) return new Response("next must be a Lantern URL", { status: 400 });
    return new Response(null, {
      status: 303,
      headers: { location: next, "set-cookie": `lantern_user=${user.id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=30` },
    });
  }
  return new Response("not found", { status: 404 });
}

// Node's request and response, as the Request and Response the handler takes and gives.
createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const request = new Request(new URL(req.url ?? "/", APP), {
    method: req.method,
    headers: Object.entries(req.headers).flatMap(([name, value]) =>
      value === undefined ? [] : [[name, Array.isArray(value) ? value.join(", ") : value]],
    ),
    ...(body ? { body } : {}),
  });
  const response = await lantern(request);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(PORT, () => console.log(`Lantern stand-in: ${APP} (board ${BOARD})`));
