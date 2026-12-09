// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
// In this repository only: lets the smoke tests run the real `cherami check` against a board that
// answers on a local port but is configured at its public address (https://feedback.example.test).
// Loaded with `node --import`, it sends each fetch for an origin in CHERAMI_CHECK_ROUTES (a JSON
// object of public origin to local origin) to the local one, path and query kept, as DNS and a
// route would. Any other origin is unreachable, as an unknown host is.
const routes = JSON.parse(process.env.CHERAMI_CHECK_ROUTES ?? "{}");
const realFetch = globalThis.fetch;

globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const target = routes[url.origin];
  if (!target) throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } });
  return realFetch(`${target}${url.pathname}${url.search}`, init);
};
