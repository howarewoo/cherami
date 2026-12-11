// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
const common = {
  className: "ca-icon",
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

export const ChevronLeft = () => (
  <svg {...common}>
    <path d="M10 3.5 5.5 8l4.5 4.5" />
  </svg>
);

export const ChevronDown = () => (
  <svg {...common}>
    <path d="m4 6 4 4 4-4" />
  </svg>
);

export const Check = () => (
  <svg {...common}>
    <path d="m3.5 8.5 3 3 6-7" />
  </svg>
);

export const ArrowUp = () => (
  <svg {...common}>
    <path d="M8 3.5v9M4 7.5l4-4 4 4" />
  </svg>
);

export const Plus = () => (
  <svg {...common}>
    <path d="M8 3.5v9M3.5 8h9" />
  </svg>
);

export const Close = () => (
  <svg {...common}>
    <path d="m4 4 8 8M12 4l-8 8" />
  </svg>
);

export const Search = () => (
  <svg {...common}>
    <circle cx="7" cy="7" r="4.25" />
    <path d="m10.25 10.25 3.25 3.25" />
  </svg>
);

export const More = () => (
  <svg {...common} fill="currentColor" stroke="none">
    <circle cx="3.5" cy="8" r="1.3" />
    <circle cx="8" cy="8" r="1.3" />
    <circle cx="12.5" cy="8" r="1.3" />
  </svg>
);

export const Pencil = () => (
  <svg {...common}>
    <path d="M10.5 3 13 5.5 6 12.5H3.5V10Z" />
  </svg>
);

export const EyeOff = () => (
  <svg {...common}>
    <path d="M2 2l12 12" />
    <path d="M6.6 3.7A6.6 6.6 0 0 1 8 3.5c3.5 0 5.5 4.5 5.5 4.5a10 10 0 0 1-1.7 2.3M4.2 4.9C2.9 6 2.5 8 2.5 8s2 4.5 5.5 4.5c1 0 1.9-.3 2.7-.8" />
    <path d="M6.6 6.7a2 2 0 0 0 2.7 2.7" />
  </svg>
);

export const Eye = () => (
  <svg {...common}>
    <path d="M1.5 8S3.8 3.5 8 3.5 14.5 8 14.5 8 12.2 12.5 8 12.5 1.5 8 1.5 8Z" />
    <circle cx="8" cy="8" r="2" />
  </svg>
);

export const ChevronRight = () => (
  <svg {...common}>
    <path d="M6 3.5 10.5 8 6 12.5" />
  </svg>
);

export const ImageIcon = () => (
  <svg {...common}>
    <rect x="2.5" y="3" width="11" height="10" rx="1.5" />
    <circle cx="6" cy="6.5" r="1" />
    <path d="m3 12 3.5-3.5 2.5 2.5 1.5-1.5 2.5 2.5" />
  </svg>
);

export const Retry = () => (
  <svg {...common}>
    <path d="M3 8a5 5 0 1 0 1.5-3.5" />
    <path d="M3 2.5v2.5h2.5" />
  </svg>
);

export const Trash = () => (
  <svg {...common}>
    <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 8.5h6l.5-8.5" />
  </svg>
);

export const Expand = () => (
  <svg {...common}>
    <path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9" />
  </svg>
);

/** Cher Ami's mark, a carrier pigeon, as in the docs site's wordmark. */
export const Pigeon = () => (
  <svg {...common} viewBox="0 0 24 24">
    <path d="M4 13.5c0-4.7 3.6-8.5 8.5-8.5 2.6 0 4.6 1 5.9 2.6L21 7l-1.2 2.6c.1.5.2 1 .2 1.5 0 4.6-3.8 7.9-8.5 7.9H4l2.2-2.4A7.6 7.6 0 0 1 4 13.5Z" />
    <circle cx="15.2" cy="9.6" r=".9" fill="currentColor" stroke="none" />
  </svg>
);

export const CommentIcon = () => (
  <svg {...common}>
    <path d="M2.5 4.5a1.5 1.5 0 0 1 1.5-1.5h8a1.5 1.5 0 0 1 1.5 1.5v5.5a1.5 1.5 0 0 1-1.5 1.5H7l-3 2.5v-2.5A1.5 1.5 0 0 1 2.5 10Z" />
  </svg>
);

export const Lock = () => (
  <svg {...common}>
    <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" />
    <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
  </svg>
);

export const Unlock = () => (
  <svg {...common}>
    <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" />
    <path d="M5.5 7V5a2.5 2.5 0 0 1 4.9-.7" />
  </svg>
);

/** A status change, in a post's timeline. */
export const StatusIcon = () => (
  <svg {...common}>
    <circle cx="8" cy="8" r="5.5" />
    <circle cx="8" cy="8" r="1.6" fill="currentColor" stroke="none" />
  </svg>
);
