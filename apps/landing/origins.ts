/**
 * The one loader for the site's origins, read from configuration and never hard-coded. Astro
 * (canonical and social URLs), the assembly script (the Worker's vars) and the Worker (hostname
 * dispatch) all read them here.
 *
 * - SITE_ORIGIN: the root host, serving the landing page and docs. Defaults to a local address.
 * - APP_ORIGIN: the app host, a reserved slot for a later live demo board. Nothing is served
 *   there yet, so it's optional and, when set, its requests are rejected like any unknown host.
 */
export interface Origins {
  site: string;
  app: string | null;
}

export const LOCAL_SITE_ORIGIN = "http://site.localhost:8787";

export function readOrigins(env: { SITE_ORIGIN?: string | undefined; APP_ORIGIN?: string | undefined }): Origins {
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
  if (!/^https?:$/.test(url.protocol) || url.origin !== value.replace(/\/$/, "")) {
    throw new Error(`${name} must be an origin such as https://example.com (no path), not "${value}".`);
  }
  return url.origin;
}
