// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).

/**
 * The "Powered by Cher Ami" notice the license requires on every page (LICENSE, section 7(b)): a
 * link to the project in the footer, with its fixed text.
 */
export const NOTICE = { text: "Powered by Cher Ami", href: "https://github.com/woostack-labs/cherami" };

/** The page's notice, as `NOTICE` describes it, or null when it's missing. */
export function notice() {
  const link = document.querySelector<HTMLAnchorElement>('footer[data-ca="footer"] a[data-ca="powered-by"]');
  return link ? { text: link.textContent, href: link.getAttribute("href") } : null;
}
