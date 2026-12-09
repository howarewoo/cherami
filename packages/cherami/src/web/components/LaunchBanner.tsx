// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { useEffect, useRef, useState } from "react";
import { useAuth } from "../auth";
import { useConfig } from "../config-context";
import { durationMs } from "../format";
import { Close } from "./icons";

/**
 * The line under the header after an app opened the board signed in with a launch link: "Signed in
 * as {name}. Not you? Sign out". A launch link isn't tied to the tab that opens it, so this is how
 * someone opening another person's link finds out before they post or vote. It stays until ×
 * (or Escape inside it), or the first page view after a post or vote. `page` names the page shown.
 */
export function LaunchBanner({ page }: { page: string }) {
  const { labels } = useConfig();
  const auth = useAuth();
  const ref = useRef<HTMLDivElement>(null);
  const [leaving, setLeaving] = useState(false);
  const shownPage = useRef(page);
  const { notePageView } = auth;
  useEffect(() => {
    if (shownPage.current === page) return;
    shownPage.current = page;
    notePageView();
  }, [page, notePageView]);

  const banner = auth.launchBanner;
  // Escape anywhere inside works like ×.
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      element.querySelector<HTMLButtonElement>("[data-launch-dismiss]")?.click();
    };
    element.addEventListener("keydown", onKeyDown);
    return () => element.removeEventListener("keydown", onKeyDown);
  }, [banner]);
  if (!banner) return null;

  // Fades out over the theme's feedback duration (no transition with reduced motion), then goes.
  const dismiss = () => {
    if (leaving) return;
    const element = ref.current;
    const hadFocus = element?.contains(document.activeElement) ?? false;
    const wait = element ? durationMs(getComputedStyle(element).transitionDuration.split(",")[0] ?? "0") : 0;
    setLeaving(true);
    setTimeout(() => {
      setLeaving(false);
      auth.dismissLaunchBanner();
      if (hadFocus) document.querySelector<HTMLElement>("main h1")?.focus();
    }, wait);
  };

  // The name in its own element; a name ending in a full stop takes the label's ("Maya R.", not "Maya R..").
  const [before = "", after = ""] = labels.launchNotice.split("{name}");
  return (
    <div data-ca="launch-banner" ref={ref} {...(leaving ? { "data-leaving": "" } : {})}>
      <div className="ca-launch-inner">
        <p className="ca-launch-text">
          {before}
          <b className="ca-launch-name">{banner.name}</b>
          {banner.name.endsWith(".") && after.startsWith(".") ? after.slice(1) : after}{" "}
          <button type="button" className="ca-launch-signout" onClick={() => void auth.signOut({ focusSignIn: true })}>
            {labels.signOut}
          </button>
        </p>
        <button
          type="button"
          className="ca-icon-button"
          data-launch-dismiss=""
          aria-label={labels.dismiss}
          onClick={dismiss}
        >
          <Close />
        </button>
      </div>
    </div>
  );
}
