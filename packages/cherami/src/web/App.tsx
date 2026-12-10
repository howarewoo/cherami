// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { useCallback, useEffect, useRef, useState } from "react";
import type { PublicConfig } from "../config/types";
import type { Viewer } from "./api";
import { AuthProvider, type Handoff } from "./auth";
import { Account } from "./components/Account";
import { Board } from "./components/Board";
import { ChevronLeft, Pigeon } from "./components/icons";
import { Link } from "./components/Link";
import { NotFound, PostPage } from "./components/PostPage";
import { LaunchBanner } from "./components/LaunchBanner";
import { SignInNotice } from "./components/SignInNotice";
import { setBasePath } from "./base";
import { ConfigContext } from "./config-context";
import { boardHref, useRoute } from "./router";

export function App({
  config,
  handoff = null,
  launch = null,
  viewer,
}: {
  config: PublicConfig;
  handoff?: Handoff | null;
  /** A launch link's token, taken from the URL before rendering (`takeLaunch`). */
  launch?: string | null;
  /** The viewer, when the page found it before rendering (automatic sign-in). */
  viewer?: Viewer | null | undefined;
}) {
  // Links, API calls and image URLs go under the board's path (src/web/base.ts).
  setBasePath(config.basePath);
  const [route, navigate] = useRoute();
  const [message, setMessage] = useState("");
  const { labels } = config;

  // The post page's back link returns to the board as it was left (sort, filter and search).
  const [home, setHome] = useState(() => boardHref("top", "all"));
  const boardUrl = route.page === "board" ? boardHref(route.sort, route.status, route.q) : null;
  if (boardUrl && boardUrl !== home) setHome(boardUrl);
  const pageKey = route.page === "post" ? `post:${route.id}` : route.page;

  // Moving between pages puts focus on the new page's heading; filter changes keep focus put.
  const shownPage = useRef(pageKey);
  useEffect(() => {
    if (shownPage.current === pageKey) return;
    shownPage.current = pageKey;
    scrollTo(0, 0);
    const focusHeading = () => document.querySelector<HTMLElement>("main h1")?.focus();
    focusHeading();
    const timer = setTimeout(focusHeading, 300);
    return () => clearTimeout(timer);
  }, [pageKey]);

  const announce = useCallback((text: string) => setMessage(text), []);

  return (
    <ConfigContext.Provider value={config}>
      <AuthProvider announce={announce} handoff={handoff} launch={launch} viewer={viewer}>
        <a data-ca="skip-link" href="#main">
          {labels.skipToPosts}
        </a>
        <header data-ca="header">
          <div className="ca-bar">
            <Link data-ca="brand" href={boardHref("top", "all")} navigate={navigate}>
              {config.logo ? <Logo logo={config.logo} scheme={config.colorScheme} /> : null}
              <span data-ca="brand-name">{config.name}</span>
              {config.label ? <span data-ca="brand-label">{config.label}</span> : null}
            </Link>
            <div className="ca-bar-actions">
              {config.backLink ? (
                <a data-ca="back-link" href={config.backLink.href}>
                  <ChevronLeft />
                  <span className="ca-back-text">{config.backLink.label}</span>
                </a>
              ) : null}
              <Account />
            </div>
          </div>
        </header>
        <main id="main" data-ca="main" tabIndex={-1}>
          <SignInNotice />
          <LaunchBanner page={pageKey} />
          {route.page === "board" ? (
            <Board sort={route.sort} status={route.status} q={route.q} navigate={navigate} announce={announce} />
          ) : route.page === "post" ? (
            <PostPage id={route.id} backHref={home} navigate={navigate} />
          ) : (
            <NotFound backHref={home} navigate={navigate} />
          )}
        </main>
        <PoweredBy />
        <output className="ca-visually-hidden" aria-live="polite">
          {message}
        </output>
      </AuthProvider>
    </ConfigContext.Provider>
  );
}

/** Cher Ami's home until it has its own domain. */
const CHERAMI_URL = "https://github.com/woostack-labs/cherami";

/**
 * The "Powered by Cher Ami" notice on every page. The license (section 7(b) of LICENSE) requires it,
 * so no config option or label hides it, and its text is fixed. The theme contract styles it.
 */
function PoweredBy() {
  return (
    <footer data-ca="footer">
      <a data-ca="powered-by" href={CHERAMI_URL}>
        Powered by <Pigeon />
        <b>Cher Ami</b>
      </a>
    </footer>
  );
}

function Logo({ logo, scheme }: { logo: NonNullable<PublicConfig["logo"]>; scheme: PublicConfig["colorScheme"] }) {
  const src = scheme === "dark" && logo.srcDark ? logo.srcDark : logo.src;
  if (!logo.srcDark || scheme !== "system") return <img data-ca="logo" src={src} alt={logo.alt} />;
  return (
    <picture>
      <source media="(prefers-color-scheme: dark)" srcSet={logo.srcDark} />
      <img data-ca="logo" src={logo.src} alt={logo.alt} />
    </picture>
  );
}
