// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import "@fontsource/lora/latin-400.css";
import "@fontsource/lora/latin-600.css";
import "@fontsource/source-sans-3/latin-400.css";
import "@fontsource/source-sans-3/latin-600.css";
import "cherami/board.css";
import "virtual:board-themes.css";
import "../styles/demo.css";
import { Select } from "@base-ui/react/select";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { useLayoutEffect, useRef, useState } from "react";
import { BRANDS, POSTS, STATUSES, type Brand, type BrandId, type Status } from "./brands";

type Filter = Status | "all";
type Sort = "top" | "trending" | "new";
const SORTS: { id: Sort; label: string; hint: string }[] = [
  { id: "top", label: "Top", hint: "Most votes" },
  { id: "trending", label: "Trending", hint: "Most votes this week" },
  { id: "new", label: "New", hint: "Newest first" },
];
const sortLabel = (sort: Sort) => SORTS.find((s) => s.id === sort)?.label ?? "Top";
const FILTERS: Filter[] = ["all", ...STATUSES];
const ROWS = 4;

const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const formatDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const countOf = (filter: Filter) => POSTS.filter((p) => filter === "all" || p.status === filter).length;

/**
 * The "your colours" demo: real board rows (the board's markup and the package's own CSS) on an
 * example board, with a switch between the default theme and three invented brands. Each look is
 * scoped to [data-board-theme], so switching swaps the board's colours, fonts, radius, density,
 * logo, name and status labels with no reload. The filters and Top/Trending/New work on the sample data.
 */
export function BoardDemo() {
  const [brandId, setBrandId] = useState<BrandId>("default");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("top");
  const [message, setMessage] = useState("");
  const brand = BRANDS.find((b) => b.id === brandId) ?? BRANDS[0]!;
  const boardRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const flip = useFlip(listRef);

  const posts = POSTS.filter((p) => filter === "all" || p.status === filter)
    .toSorted((a, b) =>
      sort === "top"
        ? b.votes - a.votes
        : sort === "trending"
          ? b.week - a.week || b.votes - a.votes || b.created.localeCompare(a.created) || b.id - a.id
          : b.created.localeCompare(a.created),
    )
    .slice(0, ROWS);

  const change = (nextFilter: Filter, nextSort: Sort) => {
    flip.capture();
    setFilter(nextFilter);
    setSort(nextSort);
    const n = Math.min(countOf(nextFilter), ROWS);
    setMessage(`${n} ${n === 1 ? "idea" : "ideas"}, sorted by ${sortLabel(nextSort)}`);
  };

  const switchBrand = (id: BrandId) => {
    if (id === brandId) return;
    setBrandId(id);
    if (!reduceMotion()) {
      boardRef.current?.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 180, easing: "ease-out" });
    }
  };

  const label = (f: Filter) => (f === "all" ? "All" : brand.statuses[f]);

  return (
    <>
      <div className="s-demo-bar">
        <p className="s-demo-caption" aria-live="polite">
          {brand.caption}
        </p>
        <ToggleGroup
          className="s-switch"
          aria-label="Board theme"
          value={[brandId]}
          onValueChange={(value: string[]) => {
            const next = BRANDS.find((b) => b.id === value[0]);
            if (next) switchBrand(next.id);
          }}
        >
          {BRANDS.map((b) => (
            <Toggle key={b.id} value={b.id}>
              {b.label}
            </Toggle>
          ))}
        </ToggleGroup>
      </div>
      <figure className="ca-demo" data-board-theme={brand.id} aria-label="An example board" ref={boardRef}>
        <header data-ca="header">
          <div className="ca-bar">
            <span data-ca="brand">
              <Mark brand={brand} />
              <span data-ca="brand-name">{brand.name}</span>
              <span data-ca="brand-label">Feedback</span>
            </span>
            <a data-ca="back-link" href="#example" onClick={(e) => e.preventDefault()}>
              <ChevronLeft />
              <span>{brand.back}</span>
            </a>
          </div>
        </header>
        <div className="ca-page" data-ca="board">
          <div className="ca-board-head">
            <h2 data-ca="board-title">Feedback</h2>
            <p data-ca="board-intro">{brand.intro}</p>
          </div>
          <div data-ca="board-controls">
            <nav data-ca="status-filter" aria-label="Filter by status">
              {FILTERS.map((f) => (
                <a
                  key={f}
                  href={`#${f}`}
                  aria-current={f === filter ? "page" : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    change(f, sort);
                  }}
                >
                  {label(f)}
                </a>
              ))}
            </nav>
            <StatusMenu
              value={filter}
              label={(f) => (f === "all" ? "All statuses" : brand.statuses[f])}
              container={boardRef}
              onChange={(f) => change(f, sort)}
            />
            <ToggleGroup
              data-ca="sort"
              aria-label="Sort posts"
              value={[sort]}
              onValueChange={(value: string[]) => {
                const next = SORTS.find((s) => s.id === value[0]);
                if (next) change(filter, next.id);
              }}
            >
              {SORTS.map((s) => (
                <Toggle key={s.id} value={s.id}>
                  {s.label}
                </Toggle>
              ))}
            </ToggleGroup>
            <SortMenu value={sort} container={boardRef} onChange={(next) => change(filter, next)} />
          </div>
          <ol data-ca="post-list" ref={listRef}>
            {posts.map((post) => {
              const [title, excerpt] = brand.ideas[post.id] ?? ["", ""];
              return (
                <li key={post.id} data-ca="post-item" data-post-id={post.id} data-status={post.status}>
                  <article className="ca-row">
                    <div className="ca-row-body">
                      <h2 data-ca="post-title">
                        <a href={`#idea-${post.id}`} onClick={(e) => e.preventDefault()}>
                          {title}
                        </a>
                      </h2>
                      <p data-ca="post-excerpt">{excerpt}</p>
                      <div data-ca="post-meta">
                        <span data-ca="status-badge" data-status={post.status}>
                          <span className="ca-visually-hidden">Status: </span>
                          {brand.statuses[post.status]}
                        </span>
                        <span>{post.author}</span>
                        <time dateTime={post.created}>{formatDate(post.created)}</time>
                      </div>
                    </div>
                    <span data-ca="vote-count" data-size="box">
                      <b>{post.votes}</b> <span>{post.votes === 1 ? "vote" : "votes"}</span>
                    </span>
                  </article>
                </li>
              );
            })}
          </ol>
        </div>
      </figure>
      <output className="s-visually-hidden" aria-live="polite">
        {message}
      </output>
    </>
  );
}

/** The phone status filter: the board's Menu button (a Base UI Select), kept inside the themed board. */
function StatusMenu(props: {
  value: Filter;
  label: (filter: Filter) => string;
  container: React.RefObject<HTMLElement | null>;
  onChange: (filter: Filter) => void;
}) {
  return (
    <div data-ca="status-menu">
      <Select.Root
        value={props.value}
        modal={false}
        onValueChange={(value: Filter | null) => {
          if (value) props.onChange(value);
        }}
      >
        <Select.Label className="ca-visually-hidden">Status</Select.Label>
        <Select.Trigger data-ca="status-menu-button">
          <span>{props.label(props.value)}</span>
          <span className="ca-count">{countOf(props.value)}</span>
          <Select.Icon render={<ChevronDown />} />
        </Select.Trigger>
        <Select.Portal container={props.container}>
          <Select.Positioner className="ca-menu-positioner" alignItemWithTrigger={false} sideOffset={4} align="start">
            <Select.Popup data-ca="status-menu-list">
              <Select.List>
                {FILTERS.map((filter) => (
                  <Select.Item key={filter} value={filter} data-ca="status-menu-option">
                    <Select.ItemText>{props.label(filter)}</Select.ItemText>
                    <span className="ca-count">{countOf(filter)}</span>
                    <span>
                      <Select.ItemIndicator render={<Check />} />
                    </span>
                  </Select.Item>
                ))}
              </Select.List>
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}

/** The phone sort control: the board's sort menu (a Base UI Select), each sort with what it means. */
function SortMenu(props: {
  value: Sort;
  container: React.RefObject<HTMLElement | null>;
  onChange: (sort: Sort) => void;
}) {
  return (
    <div data-ca="sort-menu">
      <Select.Root
        value={props.value}
        modal={false}
        onValueChange={(value: Sort | null) => {
          if (value) props.onChange(value);
        }}
      >
        <Select.Label className="ca-visually-hidden">Sort posts</Select.Label>
        <Select.Trigger data-ca="sort-menu-button">
          <span>{sortLabel(props.value)}</span>
          <Select.Icon render={<ChevronDown />} />
        </Select.Trigger>
        <Select.Portal container={props.container}>
          <Select.Positioner className="ca-menu-positioner" alignItemWithTrigger={false} sideOffset={4} align="end">
            <Select.Popup data-ca="sort-menu-list">
              <Select.List>
                {SORTS.map((s) => (
                  <Select.Item key={s.id} value={s.id} label={s.label} data-ca="sort-menu-option">
                    <span className="ca-option-text">
                      <Select.ItemText>{s.label}</Select.ItemText>
                      <span data-ca="sort-menu-hint">{s.hint}</span>
                    </span>
                    <span>
                      <Select.ItemIndicator render={<Check />} />
                    </span>
                  </Select.Item>
                ))}
              </Select.List>
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}

/**
 * Rows glide from their old places to their new ones after a sort or filter change, over the
 * board's --ca-motion-duration; new rows fade in. Instant under reduced motion.
 */
function useFlip(list: React.RefObject<HTMLOListElement | null>) {
  const before = useRef<Map<string, number> | null>(null);
  useLayoutEffect(() => {
    const old = before.current;
    before.current = null;
    const element = list.current;
    if (!old || !element || reduceMotion()) return;
    const style = getComputedStyle(element);
    const duration = Number.parseFloat(style.getPropertyValue("--ca-motion-duration")) || 0;
    const easing = style.getPropertyValue("--ca-motion-ease").trim() || "ease-out";
    for (const row of element.querySelectorAll<HTMLElement>("[data-post-id]")) {
      const top = old.get(row.dataset.postId!);
      const now = row.getBoundingClientRect().top;
      if (top === undefined) row.animate([{ opacity: 0 }, { opacity: 1 }], { duration, easing });
      else if (top !== now) {
        row.animate([{ transform: `translateY(${top - now}px)` }, { transform: "none" }], { duration, easing });
      }
    }
  });
  return {
    capture() {
      const rows = list.current?.querySelectorAll<HTMLElement>("[data-post-id]") ?? [];
      before.current = new Map([...rows].map((row) => [row.dataset.postId!, row.getBoundingClientRect().top]));
    },
  };
}

function Mark({ brand }: { brand: Brand }) {
  return (
    <svg
      data-ca="logo"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={brand.stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: brand.mark }}
    />
  );
}

const icon = {
  className: "ca-icon",
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};
const ChevronLeft = () => (
  <svg {...icon}>
    <path d="M10 3.5 5.5 8l4.5 4.5" />
  </svg>
);
const ChevronDown = () => (
  <svg {...icon}>
    <path d="m4 6 4 4 4-4" />
  </svg>
);
const Check = () => (
  <svg {...icon}>
    <path d="m3.5 8.5 3 3 6-7" />
  </svg>
);
