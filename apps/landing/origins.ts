/**
 * The one loader for the site's origins, read from configuration and never hard-coded. Astro
 * (canonical and social URLs), the assembly script (the Worker's vars) and the Worker (hostname
 * dispatch) all read them here.
 *
 * - SITE_ORIGIN: the root host, serving the landing page and docs. Defaults to a local address,
 *   except in Workers Builds (WORKERS_CI), where a missing value fails the build: the Worker would
 *   answer every request on its real host with a 404. GitHub CI only checks the build, so it keeps
 *   the default.
 * - APP_ORIGIN: the app host, a reserved slot for a later live demo board. Nothing is served
 *   there yet, so it's optional and, when set, its requests are rejected like any unknown host.
 */
export interface Origins {
  site: string;
  app: string | null;
}

export const LOCAL_SITE_ORIGIN = "http://site.localhost:8787";

export function readOrigins(env: {
  SITE_ORIGIN?: string | undefined;
  APP_ORIGIN?: string | undefined;
  WORKERS_CI?: string | undefined;
}): Origins {
  if (!env.SITE_ORIGIN && env.WORKERS_CI) {
    throw new Error(
      "SITE_ORIGIN is not set, so the Worker would answer every request with a 404. Set it in the Worker's " +
        "Settings > Build > Variables and secrets to the site's origin: https://, no path or trailing slash " +
        "(such as https://cherami.example.workers.dev).",
    );
  }
  const site = origin("SITE_ORIGIN", env.SITE_ORIGIN || LOCAL_SITE_ORIGIN);
  const app = env.APP_ORIGIN ? origin("APP_ORIGIN", env.APP_ORIGIN) : null;
  if (app && new URL(app).host === new URL(site).host) {
    throw new Error("APP_ORIGIN and SITE_ORIGIN must be different hosts.");
  }
  return { site, app };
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
