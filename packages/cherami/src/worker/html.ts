import { publicConfig } from "../config/resolve";
import type { BoardConfig } from "../config/types";

const escapeAttr = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
/** JSON that is safe inside a <script> element. */
const scriptJson = (value: unknown) =>
  JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

/**
 * Writes the board's brand into the app shell: title, favicon, colour scheme, the host theme and
 * custom CSS (custom CSS last), and the public config the web app reads on start.
 */
export function renderShell(response: Response, config: BoardConfig): Response {
  const title = [config.label, config.name].filter(Boolean).join(", ");
  const head = [
    config.favicon ? `<link rel="icon" href="${escapeAttr(config.favicon)}">` : "",
    config.theme ? `<link rel="stylesheet" href="${escapeAttr(config.theme)}">` : "",
    config.customCss ? `<link rel="stylesheet" href="${escapeAttr(config.customCss)}">` : "",
    `<script id="cherami-config" type="application/json">${scriptJson(publicConfig(config))}</script>`,
  ].join("");
  const rewritten = new HTMLRewriter()
    .on("html", { element: (el) => void el.setAttribute("data-ca-scheme", config.colorScheme) })
    .on("title", { element: (el) => void el.setInnerContent(title) })
    .on("head", { element: (el) => void el.append(head, { html: true }) })
    .transform(response);
  const headers = new Headers(rewritten.headers);
  headers.set("cache-control", "no-cache");
  headers.delete("etag");
  headers.delete("last-modified");
  return new Response(rewritten.body, { status: rewritten.status, headers });
}
