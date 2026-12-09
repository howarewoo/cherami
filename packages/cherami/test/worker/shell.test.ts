// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { describe, expect, it } from "vitest";
import { resolveConfig } from "../../src/config/resolve";
import { renderShell } from "../../src/worker/html";
import example from "../../../../examples/demo-host/cherami.config";

const shell =
  '<!doctype html><html lang="en"><head><title>Cher Ami</title></head><body><div id="root"></div></body></html>';

describe("renderShell", () => {
  it("writes the brand, stylesheets in order and the public config into the page", async () => {
    const config = resolveConfig({
      name: "Acme </script>",
      label: "Feedback",
      favicon: "/brand/favicon.svg",
      theme: "/brand/theme.css",
      customCss: "/brand/custom.css",
      colorScheme: "dark",
      ...(example.origin ? { origin: example.origin } : {}),
    });
    const response = renderShell(
      new Response(shell, { headers: { "content-type": "text/html", etag: '"abc"' } }),
      config,
    );
    expect(response.headers.get("etag")).toBeNull();
    const html = await response.text();
    expect(html).toContain('<html lang="en" data-ca-scheme="dark">');
    expect(html).toContain("<title>Feedback, Acme &lt;/script&gt;</title>");
    expect(html.indexOf("/brand/theme.css")).toBeLessThan(html.indexOf("/brand/custom.css"));
    const json = /<script id="cherami-config" type="application\/json">(.*?)<\/script>/.exec(html)?.[1] ?? "";
    expect(json).not.toContain("</script");
    const parsed = JSON.parse(json) as Record<string, unknown>;
    expect(parsed.name).toBe("Acme </script>");
    expect(parsed).not.toHaveProperty("theme");
    expect(parsed).not.toHaveProperty("origin");
  });

  it("writes the same page as Workers' HTMLRewriter did, so every platform serves one shell", async () => {
    // The prebuilt index.html's shape (vite.client.config.ts).
    const built = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Feedback</title>
    <script type="module" crossorigin src="/assets/index-abc.js"></script>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>
`;
    const config = resolveConfig({ ...example, name: "Lantern & <Co>" }, (path) => `/brand/${path.slice(2)}`);
    const title = [config.label, config.name].filter(Boolean).join(", ");
    const head = [
      `<link rel="icon" href="${config.favicon}">`,
      `<link rel="stylesheet" href="${config.theme}">`,
      `<link rel="stylesheet" href="${config.customCss}">`,
    ].join("");
    const reference = await new HTMLRewriter()
      .on("html", { element: (el) => void el.setAttribute("data-ca-scheme", config.colorScheme) })
      .on("title", { element: (el) => void el.setInnerContent(title) })
      .on("head", { element: (el) => void el.append(head, { html: true }) })
      .transform(new Response(built))
      .text();
    const page = await renderShell(new Response(built, { headers: { "content-type": "text/html" } }), config).text();
    expect(page.replace(/<script id="cherami-config"[^]*?<\/script>/, "")).toBe(reference);
  });
});
