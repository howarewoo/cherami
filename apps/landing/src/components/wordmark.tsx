// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import "../styles/wordmark.css";

/** Cher Ami's mark (a carrier pigeon) and name. */
export function Wordmark({ docs = false }: { docs?: boolean }) {
  return (
    <span className="s-wordmark">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M4 13.5c0-4.7 3.6-8.5 8.5-8.5 2.6 0 4.6 1 5.9 2.6L21 7l-1.2 2.6c.1.5.2 1 .2 1.5 0 4.6-3.8 7.9-8.5 7.9H4l2.2-2.4A7.6 7.6 0 0 1 4 13.5Z" />
        <circle cx="15.2" cy="9.6" r=".9" fill="currentColor" stroke="none" />
      </svg>
      <span>Cher Ami</span>
      {docs ? <small>Docs</small> : null}
    </span>
  );
}
