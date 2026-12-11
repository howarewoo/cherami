// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { Select } from "@base-ui/react/select";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { useEffect, useRef, useState } from "react";
import { SORTS, STATUSES, type Labels, type Sort, type Status } from "../../config/types";
import { fetchPost, fetchPosts, type PostDetail, type PostPage, type PostSummary } from "../api";
import { useAuth } from "../auth";
import { useConfig } from "../config-context";
import { durationMs, fill, formatDate } from "../format";
import { boardHref, postHref, type Filter } from "../router";
import { useFlip } from "../use-flip";
import { Check, ChevronDown, CommentIcon, ImageIcon, Plus } from "./icons";
import { Link } from "./Link";
import { HiddenBadge, PostMenu, useModerate } from "./Moderation";
import { StatusBadge } from "./parts";
import { PostSheet } from "./PostSheet";
import { SearchField } from "./Search";
import { VoteButton } from "./Vote";

const SORT_LABELS = { top: "sortTop", trending: "sortTrending", new: "sortNew" } as const satisfies Record<
  Sort,
  keyof Labels
>;
const SORT_HINTS = { top: "sortTopHint", trending: "sortTrendingHint", new: "sortNewHint" } as const satisfies Record<
  Sort,
  keyof Labels
>;
const isSort = (value: unknown): value is Sort => (SORTS as readonly unknown[]).includes(value);

const emptyCounts = (): PostPage["counts"] => ({ all: 0, open: 0, planned: 0, in_progress: 0, done: 0, declined: 0 });
const STATUS_FILTERS: Filter[] = ["all", ...STATUSES];

/** Whether a post belongs in a filter's list: hidden posts only under Hidden (admins). */
const inFilter = (post: { status: Status; hidden?: boolean }, filter: Filter) =>
  filter === "hidden" ? post.hidden === true : !post.hidden && (filter === "all" || post.status === filter);

/** The counts after one post changed from `before` to `after` (status or visibility). */
function recount(counts: PostPage["counts"], before: PostSummary, after: PostSummary) {
  const next = { ...counts };
  const add = (post: PostSummary, n: number) => {
    if (post.hidden) next.hidden = (next.hidden ?? 0) + n;
    else {
      next.all += n;
      next[post.status] += n;
    }
  };
  add(before, -1);
  add(after, 1);
  return next;
}

/** After a search: "3 posts match “dark”", plus the status when one is picked. */
function searchAnnouncement(labels: Labels, query: string, status: Filter, n: number, more: boolean) {
  const which = status === "all" ? "" : `, ${status === "hidden" ? labels.hidden : labels.statuses[status]}`;
  if (n === 0) return `${fill(labels.searchEmptyTitle, { query })}${which}`;
  const count = more ? labels.searchCountMore : n === 1 ? labels.searchCount.one : labels.searchCount.other;
  return `${fill(count, { n, query })}${which}`;
}

const excerptOf = (details: string) => details.split(/\n\s*\n/)[0]?.trim() ?? "";
const toSummary = ({ details, updatedAt: _updatedAt, history: _history, ...rest }: PostDetail): PostSummary => ({
  ...rest,
  excerpt: excerptOf(details),
});

interface BoardProps {
  sort: Sort;
  status: Filter;
  /** The search (`?q=`), or "". */
  q: string;
  navigate: (href: string, options?: { replace?: boolean }) => void;
  announce: (message: string) => void;
}

type State =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ready"; posts: PostSummary[]; counts: PostPage["counts"]; nextCursor: string | null };

export function Board({ sort, status: requested, q, navigate, announce }: BoardProps) {
  const { labels } = useConfig();
  const auth = useAuth();
  const admin = auth.viewer?.admin === true;
  // Hidden is an admin's filter; anyone else gets every status.
  const status: Filter = requested === "hidden" && !admin ? "all" : requested;
  const moderate = useModerate();
  const [attempt, setAttempt] = useState(0);
  // Signing in or out reloads the list, with the viewer's votes.
  const request = `${sort} ${status} ${attempt} ${auth.generation} ${q}`;
  const [composing, setComposing] = useState(false);
  const [fresh, setFresh] = useState<number | null>(null);
  const [result, setResult] = useState<{ request: string; state: State }>({ request: "", state: { kind: "loading" } });
  const [loadingMore, setLoadingMore] = useState(false);
  const userChange = useRef(false);
  const searchChange = useRef(false);
  const searchInput = useRef<HTMLInputElement>(null);
  // The in-flight Show more request; a new sort, filter or retry cancels it.
  const moreRequest = useRef<AbortController | null>(null);
  // While a new sort or filter loads, the previous list stays on screen, marked busy.
  const state = result.state;
  const busy = result.request !== request;

  useEffect(() => {
    moreRequest.current?.abort();
    const controller = new AbortController();
    fetchPosts({ sort, status, q }, controller.signal)
      .then((page) => {
        setResult({ request, state: { kind: "ready", ...page } });
        // A search, or a sort or status change while searching, announces how many posts match.
        if ((searchChange.current || userChange.current) && q) {
          searchChange.current = false;
          userChange.current = false;
          announce(searchAnnouncement(labels, q, status, page.posts.length, page.nextCursor !== null));
        } else if (userChange.current) {
          searchChange.current = false;
          userChange.current = false;
          const n = page.posts.length;
          const which =
            status === "all" ? labels.allStatuses : status === "hidden" ? labels.hidden : labels.statuses[status];
          announce(`${n} ${n === 1 ? "post" : "posts"}, ${which}, ${labels[SORT_LABELS[sort]]}`);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ request, state: { kind: "error" } });
      });
    return () => controller.abort();
  }, [request, sort, status, q, labels, announce]);

  const listRef = useRef<HTMLOListElement>(null);
  const posts = state.kind === "ready" ? state.posts : [];
  const animateNextChange = useFlip(listRef, posts);

  const go = (nextSort: Sort, nextStatus: Filter) => {
    userChange.current = true;
    animateNextChange();
    navigate(boardHref(nextSort, nextStatus, q), { replace: true });
  };

  // A new search keeps the sort and status, and replaces the history entry instead of adding one.
  const search = (next: string) => {
    if (next) searchChange.current = true;
    else userChange.current = true;
    animateNextChange();
    navigate(boardHref(sort, status, next), { replace: true });
  };
  const clearSearch = () => {
    search("");
    searchInput.current?.focus();
  };

  const showMore = async () => {
    if (state.kind !== "ready" || !state.nextCursor) return;
    moreRequest.current?.abort();
    const controller = new AbortController();
    moreRequest.current = controller;
    setLoadingMore(true);
    try {
      const page = await fetchPosts({ sort, status, q, cursor: state.nextCursor }, controller.signal);
      // A sort, filter or retry since the click makes this page out of date: drop it.
      if (controller.signal.aborted) return;
      setResult({ request, state: { ...state, posts: [...state.posts, ...page.posts], nextCursor: page.nextCursor } });
      if (q) {
        const n = state.posts.length + page.posts.length;
        announce(searchAnnouncement(labels, q, status, n, page.nextCursor !== null));
      }
    } catch {
      if (!controller.signal.aborted) announce(labels.loadErrorTitle);
    } finally {
      if (moreRequest.current === controller) moreRequest.current = null;
      setLoadingMore(false);
    }
  };

  const newPostButton = useRef<HTMLButtonElement>(null);
  // The New post button that opened the sheet (the header's, or the no-results state's).
  const composerOpener = useRef<HTMLButtonElement | null>(null);
  const justPosted = useRef(false);
  const openComposer = (event: { currentTarget: HTMLButtonElement }) => {
    composerOpener.current = event.currentTarget;
    justPosted.current = false;
    if (auth.viewer) setComposing(true);
    else auth.promptSignIn("post");
  };

  // A new post shows at the top of the list (until the next load), with a brief wash.
  const posted = (post: PostDetail) => {
    justPosted.current = true;
    setComposing(false);
    setFresh(post.id);
    const row = toSummary(post);
    setResult((current) => {
      const base =
        current.state.kind === "ready" ? current.state : { posts: [], nextCursor: null, counts: emptyCounts() };
      const counts = { ...base.counts, all: base.counts.all + 1, [post.status]: base.counts[post.status] + 1 };
      // A new post is visible: it belongs at the top unless the admin is looking at Hidden.
      if (status === "hidden") return { request, state: { kind: "ready", ...base, counts } };
      return {
        request,
        state: { kind: "ready", ...base, counts, posts: [row, ...base.posts.filter((p) => p.id !== post.id)] },
      };
    });
    auth.toast(labels.posted);
  };
  useEffect(() => {
    if (fresh === null) return;
    const title = listRef.current?.querySelector<HTMLAnchorElement>(
      `[data-post-id="${fresh}"] [data-ca="post-title"] a`,
    );
    title?.scrollIntoView({ block: "nearest" });
    title?.focus({ preventScroll: true });
  }, [fresh]);

  // Admin changes. A post that no longer belongs in this list fades out and the rows below close
  // the gap; otherwise it updates in place with a brief wash. Instant under reduced motion.
  const [changed, setChanged] = useState<number | null>(null);
  const [editing, setEditing] = useState<{ post: PostDetail; open: boolean } | null>(null);
  const editOpener = useRef<HTMLElement | null>(null);
  const focusAfter = useRef<number | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  // Rows that left this list, so Undo can put a post back where it was.
  const removed = useRef(new Map<number, { row: PostSummary; index: number }>());
  const latestPosts = useRef<PostSummary[]>([]);
  useEffect(() => {
    latestPosts.current = posts;
  });

  useEffect(() => {
    if (changed === null) return;
    const timer = setTimeout(() => setChanged(null), 1600);
    return () => clearTimeout(timer);
  }, [changed]);

  // After a row leaves, focus moves to the next row's title (or the heading when none is left).
  useEffect(() => {
    const id = focusAfter.current;
    if (focusTick === 0 || id === null) return;
    focusAfter.current = null;
    const title = listRef.current?.querySelector<HTMLAnchorElement>(`[data-post-id="${id}"] [data-ca="post-title"] a`);
    (title ?? document.querySelector<HTMLElement>('[data-ca="board-title"]'))?.focus({ preventScroll: true });
  }, [focusTick]);

  const applyChange = async (updated: PostDetail) => {
    const after = toSummary(updated);
    const belongs = inFilter(after, status);
    const list = listRef.current;
    const item = list?.querySelector<HTMLElement>(`[data-post-id="${updated.id}"]`) ?? null;
    const shown = latestPosts.current.find((p) => p.id === updated.id);
    const stashed = removed.current.get(updated.id);
    if (item && shown && !belongs) {
      const rows = [...(list?.querySelectorAll<HTMLElement>('[data-ca="post-item"]') ?? [])];
      const index = rows.indexOf(item);
      // Remembered as it is now (after the change), so a later change back counts from here.
      removed.current.set(updated.id, { row: after, index });
      const next = rows[index + 1] ?? rows[index - 1];
      if (item.contains(document.activeElement) || document.activeElement === document.body) {
        focusAfter.current = next ? Number(next.dataset.postId) : -1;
      }
      await fadeOut(item);
    }
    if (!shown && belongs) removed.current.delete(updated.id);
    if ((shown && !belongs) || (!shown && belongs && stashed)) animateNextChange();
    // The updater stays pure (React may run it twice).
    setResult((current) => {
      if (current.state.kind !== "ready") return current;
      const rows = current.state.posts;
      const index = rows.findIndex((p) => p.id === updated.id);
      const before = index >= 0 ? rows[index] : stashed?.row;
      const counts = before ? recount(current.state.counts, before, after) : current.state.counts;
      let next = rows;
      if (index >= 0)
        next = belongs ? rows.map((p) => (p.id === updated.id ? after : p)) : rows.filter((p) => p.id !== updated.id);
      else if (belongs && stashed) next = [...rows.slice(0, stashed.index), after, ...rows.slice(stashed.index)];
      return { ...current, state: { ...current.state, counts, posts: next } };
    });
    if (focusAfter.current !== null) setFocusTick((n) => n + 1);
    if (belongs) setChanged(updated.id);
  };

  const changeStatus = async (post: PostSummary, next: Status) => {
    const updated = await moderate(post.id, { status: next });
    if (!updated) return;
    await applyChange(updated);
    announce(fill(labels.statusChanged, { status: labels.statuses[next] }));
  };

  const setHidden = async (post: { id: number }, hidden: boolean): Promise<void> => {
    const updated = await moderate(post.id, { hidden });
    if (!updated) return;
    await applyChange(updated);
    if (hidden) auth.toast(labels.hiddenToast, { label: labels.undo, run: () => void setHidden(updated, false) });
    else auth.toast(labels.unhiddenToast);
    announce(hidden ? labels.hiddenToast : labels.unhiddenToast);
  };

  // The list has excerpts, so Edit loads the full post first.
  const edit = async (post: PostSummary) => {
    editOpener.current =
      listRef.current?.querySelector<HTMLElement>(`[data-post-id="${post.id}"] .ca-row-action`) ?? null;
    try {
      setEditing({ post: await fetchPost(post.id), open: true });
    } catch {
      auth.toast(labels.loadErrorTitle);
    }
  };

  const editSheet = editing ? (
    <PostSheet
      open={editing.open}
      editing={editing.post}
      onClose={() => setEditing({ ...editing, open: false })}
      onPosted={(post) => {
        setEditing({ post, open: false });
        void applyChange(post);
        auth.toast(labels.saved);
      }}
      returnFocus={() => editOpener.current}
    />
  ) : null;

  const head = (
    <div className="ca-board-head">
      <div className="ca-board-head-row">
        <h1 data-ca="board-title" tabIndex={-1}>
          {labels.boardTitle}
        </h1>
        {auth.available ? (
          <button
            type="button"
            className="ca-button"
            data-kind="primary"
            data-ca="new-post-button"
            ref={newPostButton}
            onClick={openComposer}
          >
            <Plus />
            {labels.newPost}
          </button>
        ) : null}
      </div>
      <p data-ca="board-intro">{labels.boardIntro}</p>
      <PostSheet
        open={composing}
        onClose={() => setComposing(false)}
        onPosted={posted}
        // After a post, focus moves to it in the list instead of back to New post.
        returnFocus={() =>
          justPosted.current
            ? false
            : composerOpener.current?.isConnected
              ? composerOpener.current
              : newPostButton.current
        }
      />
      {editSheet}
    </div>
  );

  if (state.kind === "error") {
    return (
      <div className="ca-page" data-ca="board">
        {head}
        <div data-ca="load-error" role="alert">
          <h2>{labels.loadErrorTitle}</h2>
          <p>{labels.loadErrorBody}</p>
          <button type="button" className="ca-button" onClick={() => setAttempt((n) => n + 1)}>
            {labels.retry}
          </button>
        </div>
      </div>
    );
  }

  if (state.kind === "loading") {
    return (
      <div className="ca-page" data-ca="board">
        {head}
        <output data-ca="loading">{labels.loading}</output>
      </div>
    );
  }

  // An empty board has nothing to sort or filter: just the heading and the empty state.
  if (state.counts.all === 0 && !(admin && (state.counts.hidden ?? 0) > 0)) {
    return (
      <div className="ca-page" data-ca="board">
        {head}
        <div data-ca="empty">
          <h2>{labels.emptyTitle}</h2>
          <p>{labels.emptyBody}</p>
        </div>
      </div>
    );
  }

  const label = (filter: Filter) =>
    filter === "all" ? labels.allStatuses : filter === "hidden" ? labels.hidden : labels.statuses[filter];

  return (
    <div className="ca-page" data-ca="board">
      {head}
      <div data-ca="board-controls">
        <SearchField query={q} onSearch={search} inputRef={searchInput} />
        <nav data-ca="status-filter" aria-label={labels.statusFilter}>
          {STATUS_FILTERS.map((filter) => (
            <Link
              key={filter}
              href={boardHref(sort, filter, q)}
              aria-current={filter === status ? "page" : undefined}
              navigate={() => go(sort, filter)}
            >
              {label(filter)}
            </Link>
          ))}
          {admin ? (
            <>
              <span className="ca-filter-divider" aria-hidden="true" />
              <Link
                href={boardHref(sort, "hidden", q)}
                aria-current={status === "hidden" ? "page" : undefined}
                navigate={() => go(sort, "hidden")}
              >
                {labels.hidden}
                <span className="ca-count">{state.counts.hidden ?? 0}</span>
              </Link>
            </>
          ) : null}
        </nav>
        <StatusMenu
          value={status}
          counts={state.counts}
          label={label}
          withHidden={admin}
          onChange={(next) => go(sort, next)}
        />
        <ToggleGroup
          data-ca="sort"
          aria-label={labels.sortLabel}
          value={[sort]}
          onValueChange={(value: string[]) => {
            const next = value[0];
            if (isSort(next)) go(next, status);
          }}
        >
          {SORTS.map((value) => (
            <Toggle key={value} value={value}>
              {labels[SORT_LABELS[value]]}
            </Toggle>
          ))}
        </ToggleGroup>
        <SortMenu value={sort} onChange={(next) => go(next, status)} />
      </div>

      {posts.length === 0 && q ? (
        <div data-ca="empty" data-reason="search">
          <h2>{fill(labels.searchEmptyTitle, { query: q })}</h2>
          <p>{labels.searchEmptyBody}</p>
          <p className="ca-empty-actions">
            {auth.available ? (
              <button type="button" className="ca-button" onClick={openComposer}>
                <Plus />
                {labels.newPost}
              </button>
            ) : null}
            <button type="button" className="ca-button" onClick={clearSearch}>
              {labels.clearSearch}
            </button>
            {status !== "all" ? (
              <button type="button" className="ca-link-button" onClick={() => go(sort, "all")}>
                {labels.filterEmptyAction}
              </button>
            ) : null}
          </p>
        </div>
      ) : posts.length === 0 && status === "hidden" ? (
        <div data-ca="empty">
          <h2>{labels.hiddenEmptyTitle}</h2>
          <p>{labels.hiddenEmptyBody}</p>
        </div>
      ) : posts.length === 0 ? (
        <div data-ca="empty">
          <h2>{labels.filterEmptyTitle.replace("{status}", label(status))}</h2>
          <p>
            <button type="button" className="ca-link-button" onClick={() => go(sort, "all")}>
              {labels.filterEmptyAction}
            </button>
          </p>
        </div>
      ) : (
        <ol data-ca="post-list" ref={listRef} aria-busy={busy || undefined}>
          {posts.map((post) => (
            <li
              key={post.id}
              data-ca="post-item"
              data-post-id={post.id}
              data-status={post.status}
              data-fresh={post.id === fresh || undefined}
              data-hidden={post.hidden || undefined}
              data-changed={post.id === changed || undefined}
            >
              <article className="ca-row" data-vote="trail">
                <div className="ca-row-body">
                  <h2 data-ca="post-title">
                    <Link href={postHref(post.id)} navigate={navigate}>
                      {post.title}
                    </Link>
                  </h2>
                  {post.excerpt ? <p data-ca="post-excerpt">{post.excerpt}</p> : null}
                  <div data-ca="post-meta">
                    <StatusBadge status={post.status} />
                    {post.hidden ? <HiddenBadge /> : null}
                    <span>{post.author.displayName}</span>
                    <time dateTime={post.createdAt}>{formatDate(post.createdAt)}</time>
                    {post.imageCount ? <ImageCount n={post.imageCount} /> : null}
                    {post.commentCount ? <CommentCount n={post.commentCount} /> : null}
                    {admin ? (
                      <span data-ca="row-admin">
                        <PostMenu
                          post={post}
                          onStatus={(next) => void changeStatus(post, next)}
                          onEdit={() => void edit(post)}
                          onHidden={(hidden) => void setHidden(post, hidden)}
                          openPost={{ href: postHref(post.id), navigate }}
                        />
                      </span>
                    ) : null}
                  </div>
                </div>
                <VoteButton post={post} />
              </article>
            </li>
          ))}
        </ol>
      )}

      {state.nextCursor ? (
        <div data-ca="show-more">
          <button type="button" className="ca-button" onClick={showMore} disabled={loadingMore}>
            {labels.showMore}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** Phone status filter: a compact button opening a themed list with counts (Base UI Select). */
function StatusMenu(props: {
  value: Filter;
  counts: PostPage["counts"];
  label: (filter: Filter) => string;
  /** Admins also get Hidden, after the statuses. */
  withHidden: boolean;
  onChange: (filter: Filter) => void;
}) {
  const option = (filter: Filter) => (
    <Select.Item key={filter} value={filter} data-ca="status-menu-option">
      <Select.ItemText>{props.label(filter)}</Select.ItemText>
      <span className="ca-count">{filter === "hidden" ? (props.counts.hidden ?? 0) : props.counts[filter]}</span>
      <span>
        <Select.ItemIndicator render={<Check />} />
      </span>
    </Select.Item>
  );
  const { labels } = useConfig();
  return (
    <div data-ca="status-menu">
      <Select.Root
        value={props.value}
        modal={false}
        onValueChange={(value: Filter | null) => {
          if (value) props.onChange(value);
        }}
      >
        <Select.Label className="ca-visually-hidden">{labels.statusFilter}</Select.Label>
        <Select.Trigger data-ca="status-menu-button">
          <span>{props.label(props.value)}</span>
          <span className="ca-count">
            {props.value === "hidden" ? (props.counts.hidden ?? 0) : props.counts[props.value]}
          </span>
          <Select.Icon render={<ChevronDown />} />
        </Select.Trigger>
        <Select.Portal>
          <Select.Positioner className="ca-menu-positioner" alignItemWithTrigger={false} sideOffset={4} align="start">
            <Select.Popup data-ca="status-menu-list">
              <Select.List>
                {STATUS_FILTERS.map(option)}
                {props.withHidden ? (
                  <>
                    <Select.Separator className="ca-menu-separator" />
                    {option("hidden")}
                  </>
                ) : null}
              </Select.List>
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}

/** Phone sort control: a compact button opening the sorts, each with a line saying what it means (Base UI Select). */
function SortMenu(props: { value: Sort; onChange: (sort: Sort) => void }) {
  const { labels } = useConfig();
  return (
    <div data-ca="sort-menu">
      <Select.Root
        value={props.value}
        modal={false}
        onValueChange={(value: Sort | null) => {
          if (isSort(value)) props.onChange(value);
        }}
      >
        <Select.Label className="ca-visually-hidden">{labels.sortLabel}</Select.Label>
        <Select.Trigger data-ca="sort-menu-button">
          <span>{labels[SORT_LABELS[props.value]]}</span>
          <Select.Icon render={<ChevronDown />} />
        </Select.Trigger>
        <Select.Portal>
          <Select.Positioner className="ca-menu-positioner" alignItemWithTrigger={false} sideOffset={4} align="end">
            <Select.Popup data-ca="sort-menu-list">
              <Select.List>
                {SORTS.map((value) => (
                  <Select.Item key={value} value={value} label={labels[SORT_LABELS[value]]} data-ca="sort-menu-option">
                    <span className="ca-option-text">
                      <Select.ItemText>{labels[SORT_LABELS[value]]}</Select.ItemText>
                      <span data-ca="sort-menu-hint">{labels[SORT_HINTS[value]]}</span>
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

/** Fades a row out before it leaves the list (transform and opacity only). */
async function fadeOut(item: HTMLElement) {
  if (typeof item.animate !== "function" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const style = getComputedStyle(item);
  const duration = durationMs(style.getPropertyValue("--ca-motion-duration-feedback"));
  if (duration <= 0) return;
  const easing = style.getPropertyValue("--ca-motion-ease").trim() || "ease-out";
  await item
    .animate(
      [
        { opacity: 1, transform: "none" },
        { opacity: 0, transform: "scale(0.98)" },
      ],
      {
        duration,
        easing,
        fill: "forwards",
      },
    )
    .finished.catch(() => undefined);
}

/** A list row's image icon and count, read as "3 images". */
function ImageCount({ n }: { n: number }) {
  const { labels } = useConfig();
  const text = fill(n === 1 ? labels.imagesCount.one : labels.imagesCount.other, { n });
  return (
    <span data-ca="image-count" title={text}>
      <ImageIcon />
      <span aria-hidden="true">{n}</span>
      <span className="ca-visually-hidden">{text}</span>
    </span>
  );
}

/** A list row's comment icon and count, read as "3 comments": visible comments only. */
function CommentCount({ n }: { n: number }) {
  const { labels } = useConfig();
  const text = fill(n === 1 ? labels.commentsCount.one : labels.commentsCount.other, { n });
  return (
    <span data-ca="comment-count" title={text}>
      <CommentIcon />
      <span aria-hidden="true">{n}</span>
      <span className="ca-visually-hidden">{text}</span>
    </span>
  );
}
