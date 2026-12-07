// A stand-in for the Lantern app, for local development only. It signs anyone in and sends them
// back to the board with a handoff token, the way a real host's server would:
//   GET  /.well-known/jwks.json  the public key the board verifies tokens with
//   GET  /sign-in?return_to=…    a form to pick who to sign in as
//   POST /sign-in                mints a 2-minute ES256 token and redirects to return_to#token=…
// It follows the host contract in the README: return_to must be on the board's origin, and its
// cherami_state is signed into the token as the nonce claim.
// Root `pnpm dev` runs it with the board; alone, `pnpm --filter cherami-demo-host dev`. The key is new on every start.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

const PORT = 5174;
const ISSUER = `http://localhost:${PORT}`;
const BOARD = process.env.CHERAMI_ORIGIN ?? "http://localhost:5173"; // the board's `origin`

const { privateKey, publicKey } = await generateKeyPair("ES256");
const kid = `dev-${Date.now()}`;
const jwks = { keys: [{ ...(await exportJWK(publicKey)), kid, alg: "ES256", use: "sig" }] };

const USERS = [
  { sub: "lantern-maya", name: "Maya R." },
  { sub: "lantern-jonas", name: "Jonas P." },
  { sub: "lantern-admin", name: "Ada Admin" }, // in the example config's adminUserIds
];

const escape = (text) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
// Only send tokens back to the board: an exact origin match, never a string prefix. The board puts
// its sign-in state in the return URL; it goes into the token as the nonce claim.
function boardReturn(value) {
  if (typeof value !== "string" || !URL.canParse(value)) return null;
  const url = new URL(value);
  const state = url.searchParams.get("cherami_state");
  return url.origin === new URL(BOARD).origin && state ? { href: url.href, state } : null;
}

function page(returnTo) {
  const options = USERS.map(
    (u) =>
      `<label><input type="radio" name="sub" value="${u.sub}" ${u.sub === USERS[0].sub ? "checked" : ""}> ${escape(u.name)}</label>`,
  ).join("<br>");
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Lantern: sign in</title>
<body style="font: 16px system-ui; max-width: 28rem; margin: 3rem auto; padding: 0 1rem">
<h1>Lantern (dev stand-in)</h1>
<p>Sign in as:</p>
<form method="post" action="/sign-in">${options}
<input type="hidden" name="return_to" value="${escape(returnTo)}">
<p><button>Sign in and go back to feedback</button></p></form>`;
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", ISSUER);
  if (url.pathname === "/.well-known/jwks.json") {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "max-age=300" });
    return res.end(JSON.stringify(jwks));
  }
  if (url.pathname === "/sign-in" && req.method === "GET") {
    const back = boardReturn(url.searchParams.get("return_to"));
    if (!back) return res.writeHead(400).end("return_to must be a board URL with cherami_state");
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(page(back.href));
  }
  if (url.pathname === "/sign-in" && req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const form = new URLSearchParams(body);
    const user = USERS.find((u) => u.sub === form.get("sub")) ?? USERS[0];
    const back = boardReturn(form.get("return_to"));
    if (!back) return res.writeHead(400).end("return_to must be a board URL with cherami_state");
    const token = await new SignJWT({ name: user.name, nonce: back.state })
      .setProtectedHeader({ alg: "ES256", kid })
      .setSubject(user.sub)
      .setAudience(BOARD)
      .setIssuer(ISSUER)
      .setIssuedAt()
      .setExpirationTime("2m")
      .setJti(randomUUID())
      .sign(privateKey);
    res.writeHead(303, { location: `${back.href}#token=${token}` });
    return res.end();
  }
  res.writeHead(404).end("not found");
}).listen(PORT, () => console.log(`Lantern stand-in: ${ISSUER} (board ${BOARD})`));
