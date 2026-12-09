// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
/** A docs page's URL in the site's canonical form, with the trailing slash (Astro's trailingSlash: "always"). */
export const docsUrl = (slugs: string[]) => `/docs/${slugs.map(encodeURI).join("/")}${slugs.length ? "/" : ""}`;
