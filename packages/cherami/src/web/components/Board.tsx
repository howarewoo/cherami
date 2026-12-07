import { Select } from "@base-ui/react/select";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { useEffect, useRef, useState } from "react";
import { STATUSES, type Sort, type Status } from "../../config/types";
import { fetchPosts, type PostDetail, type PostPage, type PostSummary } from "../api";
import { useAuth } from "../auth";
import { useConfig } from "../config-context";
import { formatDate } from "../format";
import { boardHref } from "../router";
import { useFlip } from "../use-flip";
import { Check, ChevronDown, Plus } from "./icons";
import { Link } from "./Link";
import { StatusBadge } from "./parts";
import { PostSheet } from "./PostSheet";
import { VoteButton } from "./Vote";

type Filter = Status | "all";
const emptyCounts = (): PostPage["counts"] => ({ all: 0, open: 0, planned: 0, in_progress: 0, done: 0, declined: 0 });
const FILTERS: Filter[] = ["all", ...STATUSES];

interface BoardProps {
  sort: Sort;
  status: Filter;
  navigate: (href: string, options?: { replace?: boolean }) => void;
  announce: (message: string) => void;
}

type State =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ready"; posts: PostSummary[]; counts: PostPage["counts"]; nextCursor: string | null };

export function Board({ sort, status, navigate, announce }: BoardProps) {
  const { labels } = useConfig();
  const auth = useAuth();
  const [attempt, setAttempt] = useState(0);
  // Signing in or out reloads the list, with the viewer's votes.
  const request = `${sort} ${status} ${attempt} ${auth.generation}`;
  const [composing, setComposing] = useState(false);
  const [fresh, setFresh] = useState<number | null>(null);
  const [result, setResult] = useState<{ request: string; state: State }>({ request: "", state: { kind: "loading" } });
  const [loadingMore, setLoadingMore] = useState(false);
  const userChange = useRef(false);
  // The in-flight Show more request; a new sort, filter or retry cancels it.
  const moreRequest = useRef<AbortController | null>(null);
  // While a new sort or filter loads, the previous list stays on screen, marked busy.
  const state = result.state;
  const busy = result.request !== request;

  useEffect(() => {
    moreRequest.current?.abort();
    const controller = new AbortController();
    fetchPosts({ sort, status }, controller.signal)
      .then((page) => {
        setResult({ request, state: { kind: "ready", ...page } });
        if (userChange.current) {
          userChange.current = false;
          const n = page.posts.length;
          const which = status === "all" ? labels.allStatuses : labels.statuses[status];
          announce(`${n} ${n === 1 ? "post" : "posts"}, ${which}, ${sort === "top" ? labels.sortTop : labels.sortNew}`);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ request, state: { kind: "error" } });
      });
    return () => controller.abort();
  }, [request, sort, status, labels, announce]);

  const listRef = useRef<HTMLOListElement>(null);
  const posts = state.kind === "ready" ? state.posts : [];
  const animateNextChange = useFlip(listRef, posts);

  const go = (nextSort: Sort, nextStatus: Filter) => {
    userChange.current = true;
    animateNextChange();
    navigate(boardHref(nextSort, nextStatus), { replace: true });
  };

  const showMore = async () => {
    if (state.kind !== "ready" || !state.nextCursor) return;
    moreRequest.current?.abort();
    const controller = new AbortController();
    moreRequest.current = controller;
    setLoadingMore(true);
    try {
      const page = await fetchPosts({ sort, status, cursor: state.nextCursor }, controller.signal);
      // A sort, filter or retry since the click makes this page out of date: drop it.
      if (controller.signal.aborted) return;
      setResult({ request, state: { ...state, posts: [...state.posts, ...page.posts], nextCursor: page.nextCursor } });
    } catch {
      if (!controller.signal.aborted) announce(labels.loadErrorTitle);
    } finally {
      if (moreRequest.current === controller) moreRequest.current = null;
      setLoadingMore(false);
    }
  };

  const newPostButton = useRef<HTMLButtonElement>(null);
  const justPosted = useRef(false);
  const openComposer = () => {
    justPosted.current = false;
    if (auth.viewer) setComposing(true);
    else auth.promptSignIn("post");
  };

  // A new post shows at the top of the list (until the next load), with a brief wash.
  const posted = (post: PostDetail) => {
    justPosted.current = true;
    setComposing(false);
    setFresh(post.id);
    const { details: _details, updatedAt: _updatedAt, ...rest } = post;
    const row: PostSummary = { ...rest, excerpt: post.details.split(/\n\s*\n/)[0]?.trim() ?? "" };
    setResult((current) => {
      const base =
        current.state.kind === "ready" ? current.state : { posts: [], nextCursor: null, counts: emptyCounts() };
      const counts = { ...base.counts, all: base.counts.all + 1, [post.status]: base.counts[post.status] + 1 };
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
        returnFocus={() => (justPosted.current ? false : newPostButton.current)}
      />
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
  if (state.counts.all === 0) {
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

  const label = (filter: Filter) => (filter === "all" ? labels.allStatuses : labels.statuses[filter]);

  return (
    <div className="ca-page" data-ca="board">
      {head}
      <div data-ca="board-controls">
        <nav data-ca="status-filter" aria-label={labels.statusFilter}>
          {FILTERS.map((filter) => (
            <Link
              key={filter}
              href={boardHref(sort, filter)}
              aria-current={filter === status ? "page" : undefined}
              navigate={() => go(sort, filter)}
            >
              {label(filter)}
            </Link>
          ))}
        </nav>
        <StatusMenu value={status} counts={state.counts} label={label} onChange={(next) => go(sort, next)} />
        <ToggleGroup
          data-ca="sort"
          aria-label={labels.sortLabel}
          value={[sort]}
          onValueChange={(value: string[]) => {
            const next = value[0];
            if (next === "top" || next === "new") go(next, status);
          }}
        >
          <Toggle value="top">{labels.sortTop}</Toggle>
          <Toggle value="new">{labels.sortNew}</Toggle>
        </ToggleGroup>
      </div>

      {posts.length === 0 ? (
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
            >
              <article className="ca-row" data-vote="trail">
                <div className="ca-row-body">
                  <h2 data-ca="post-title">
                    <Link href={`/posts/${post.id}`} navigate={navigate}>
                      {post.title}
                    </Link>
                  </h2>
                  {post.excerpt ? <p data-ca="post-excerpt">{post.excerpt}</p> : null}
                  <div data-ca="post-meta">
                    <StatusBadge status={post.status} />
                    <span>{post.author.displayName}</span>
                    <time dateTime={post.createdAt}>{formatDate(post.createdAt)}</time>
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
  onChange: (filter: Filter) => void;
}) {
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
          <span className="ca-count">{props.counts[props.value]}</span>
          <Select.Icon render={<ChevronDown />} />
        </Select.Trigger>
        <Select.Portal>
          <Select.Positioner className="ca-menu-positioner" alignItemWithTrigger={false} sideOffset={4} align="start">
            <Select.Popup data-ca="status-menu-list">
              <Select.List>
                {FILTERS.map((filter) => (
                  <Select.Item key={filter} value={filter} data-ca="status-menu-option">
                    <Select.ItemText>{props.label(filter)}</Select.ItemText>
                    <span className="ca-count">{props.counts[filter]}</span>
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
