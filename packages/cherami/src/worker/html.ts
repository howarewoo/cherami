// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { publicConfig } from "../config/resolve";
import type { BoardConfig } from "../config/types";

const escapeAttr = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
/** JSON that is safe inside a <script> element. */
const scriptJson = (value: unknown) =>
  JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

const escapeText = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Writes the board's brand into the app shell: title, favicon, colour scheme, the host theme and
 * custom CSS (custom CSS last), and the public config the web app reads on start. It also puts the
 * board's base path into the prebuilt UI's relative file URLs (./assets/…), so the page loads its
 * files from under the board at any depth. Plain string edits of the prebuilt index.html, so every
 * platform renders the same page.
 */
export function renderShell(response: Response, config: BoardConfig): Response {
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-cache");
  headers.delete("etag");
  headers.delete("last-modified");
  headers.delete("content-length");
  const page = response.text().then((html) => brandShell(html, config));
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(new TextEncoder().encode(await page));
      controller.close();
    },
  });
  return new Response(body, { status: response.status, headers });
}

function brandShell(html: string, config: BoardConfig): string {
  const title = [config.label, config.name].filter(Boolean).join(", ");
  const head = [
    config.favicon ? `<link rel="icon" href="${escapeAttr(config.favicon)}">` : "",
    config.theme ? `<link rel="stylesheet" href="${escapeAttr(config.theme)}">` : "",
    config.customCss ? `<link rel="stylesheet" href="${escapeAttr(config.customCss)}">` : "",
    `<script id="cherami-config" type="application/json">${scriptJson(publicConfig(config))}</script>`,
  ].join("");
  const scheme = ` data-ca-scheme="${escapeAttr(config.colorScheme)}"`;
  return html
    .replace(
      /(<(?:script|link)\b[^>]*?\s(?:src|href)=")\.\//gi,
      (_, start: string) => `${start}${escapeAttr(config.basePath)}/`,
    )
    .replace(/<html\b([^>]*)>/i, (_, attributes: string) => `<html${attributes}${scheme}>`)
    .replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${escapeText(title)}</title>`)
    .replace(/<\/head>/i, () => `${head}</head>`);
}
