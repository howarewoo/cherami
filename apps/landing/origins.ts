// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
/**
 * The one loader for the site's origin, read from configuration and never hard-coded. Astro
 * (canonical and social URLs), the assembly script (the Worker's vars) and the Worker (hostname
 * check) all read it here.
 *
 * SITE_ORIGIN is the host serving the landing page and docs. It defaults to a local address,
 * except in Workers Builds (WORKERS_CI), where a missing value fails the build: the Worker would
 * answer every request on its real host with a 404. GitHub CI only checks the build, so it keeps
 * the default. The demo board is its own Worker (apps/app), with no origin here.
 */
export interface Origins {
  site: string;
}

export const LOCAL_SITE_ORIGIN = "http://site.localhost:8787";

export function readOrigins(env: { SITE_ORIGIN?: string | undefined; WORKERS_CI?: string | undefined }): Origins {
  if (!env.SITE_ORIGIN && env.WORKERS_CI) {
    throw new Error(
      "SITE_ORIGIN is not set, so the Worker would answer every request with a 404. Set it in the Worker's " +
        "Settings > Build > Variables and secrets to the site's origin: https://, no path or trailing slash " +
        "(such as https://landing.example.workers.dev).",
    );
  }
  return { site: origin("SITE_ORIGIN", env.SITE_ORIGIN || LOCAL_SITE_ORIGIN) };
}

function origin(name: string, value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be an origin such as https://example.com, not "${value}".`);
  }
  if (!/^https?:$/.test(url.protocol) || url.origin !== value) {
    throw new Error(
      `${name} must be an origin such as https://example.com (no path or trailing slash), not "${value}".`,
    );
  }
  return url.origin;
}
