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
