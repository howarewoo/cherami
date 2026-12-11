// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { Menu } from "@base-ui/react/menu";
import { Fragment, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  addComment,
  ApiError,
  deleteComment,
  fetchTimeline,
  setCommentHidden,
  type PostComment,
  type PostDetail,
  type TimelineEntry,
  type TimelineEvent,
  type TimelinePage,
} from "../api";
import type { Labels } from "../../config/types";
import { useAuth } from "../auth";
import { useConfig } from "../config-context";
import { charCount, fill, formatDate, waitText } from "../format";
import { Eye, EyeOff, ImageIcon, Lock, More, Pencil, StatusIcon, Trash, Unlock } from "./icons";
import { HiddenBadge } from "./Moderation";
import { StatusBadge } from "./parts";
import { Sheet } from "./Sheet";

// The server's limit (COMMENT_MAX), in characters, and how close to it the counter shows.
const COMMENT_MAX = 2000;
const NEAR = 200;
// How long a new or changed row keeps the board's wash.
const WASH_MS = 1600;

type ListState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ready"; entries: TimelineEntry[]; nextCursor: string | null; count: number };

const entryKey = (entry: TimelineEntry) => (entry.type === "comment" ? `c${entry.comment.id}` : `e${entry.event.id}`);

/**
 * A post's comments, and the changes made to it among them, oldest first: the board's timeline
 * under the post. The server decides which changes this viewer gets; admins get every one, the
 * admin-only ones marked. The box sits below the list, or a line saying why there's none.
 */
export function Comments({
  post,
  onPost,
  onLock,
}: {
  post: PostDetail;
  /** The post's admin view as the server now has it (after hiding a comment). */
  onPost: (post: PostDetail) => void;
  onLock: (locked: boolean) => void;
}) {
  const config = useConfig();
  const { labels } = config;
  const auth = useAuth();
  const admin = auth.viewer?.admin === true;
  const [attempt, setAttempt] = useState(0);
  // Signing in or out reloads it (admins get hidden comments and every change), without clearing
  // it first: until the new answer comes, `list` is "loading" only for another post or a retry.
  const request = `${post.id} ${attempt} ${auth.generation}`;
  const [result, setResult] = useState<{ request: string; list: ListState }>({
    request: "",
    list: { kind: "loading" },
  });
  const samePost = result.request.split(" ")[0] === String(post.id);
  const list: ListState =
    result.request === request || (samePost && result.list.kind === "ready") ? result.list : { kind: "loading" };
  const setList = (change: (current: ListState) => ListState) =>
    setResult((current) => ({ request: current.request, list: change(current.list) }));
  const [loadingMore, setLoadingMore] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  // A comment an admin just hid or unhid gets the board's brief "changed" wash.
  const [changed, setChanged] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<PostComment | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const wash = (key: string) => {
    setFresh(key);
    setTimeout(() => setFresh((current) => (current === key ? null : current)), WASH_MS);
  };

  useEffect(() => {
    const controller = new AbortController();
    const id = Number(request.split(" ")[0]);
    fetchTimeline(id, null, controller.signal)
      .then((page) => setResult({ request, list: { kind: "ready", ...page } }))
      .catch(() => {
        if (!controller.signal.aborted) setResult({ request, list: { kind: "error" } });
      });
    return () => controller.abort();
  }, [request]);

  // An admin's change to the post (a status, an edit, a lock, a comment hidden) is a new entry in
  // its record. With every page loaded, the timeline reloads and the new row gets the board's
  // brief wash at the end; with pages left, it shows when they get there.
  const listRef = useRef(list);
  useEffect(() => {
    listRef.current = list;
  });
  const newest = post.history?.[0];
  const newestKey = newest ? `${post.id} ${post.history?.length} ${newest.kind} ${newest.at}` : "";
  const seenNewest = useRef(newestKey);
  useEffect(() => {
    if (newestKey === seenNewest.current) return;
    seenNewest.current = newestKey;
    const current = listRef.current;
    if (current.kind !== "ready" || current.nextCursor) return;
    const id = Number(newestKey.split(" ")[0]);
    let cancelled = false;
    void (async () => {
      const entries: TimelineEntry[] = [];
      let cursor: string | null = null;
      let count = current.count;
      do {
        const page: TimelinePage = await fetchTimeline(id, cursor);
        entries.push(...page.entries);
        cursor = page.nextCursor;
        count = page.count;
      } while (cursor);
      if (cancelled) return;
      const before = new Set(current.entries.map(entryKey));
      const added = entries.map(entryKey).filter((key) => !before.has(key) && key.startsWith("e"));
      setResult((now) => ({ request: now.request, list: { kind: "ready", entries, nextCursor: null, count } }));
      const last = added.at(-1);
      if (last) {
        setFresh(last);
        setTimeout(() => setFresh((shown) => (shown === last ? null : shown)), WASH_MS);
      }
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [newestKey]);

  // A new row can land off screen; bring it into view once it renders.
  useEffect(() => {
    if (fresh !== null) document.querySelector(`[data-entry="${fresh}"]`)?.scrollIntoView({ block: "nearest" });
  }, [fresh]);

  const ready = list.kind === "ready" ? list : null;
  const count = ready?.count ?? 0;
  const isComment = (entry: TimelineEntry, id: number) => entry.type === "comment" && entry.comment.id === id;
  const update = (change: (current: Extract<ListState, { kind: "ready" }>) => Partial<ListState>) =>
    setList((current) => (current.kind === "ready" ? ({ ...current, ...change(current) } as ListState) : current));
  // After the last page, Show more goes away: focus moves to the first row it loaded.
  const focusEntry = (key: string) =>
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-entry="${key}"]`)?.focus());
  const replace = (id: number, next: PostComment | null) =>
    update((current) => ({
      entries: next
        ? current.entries.map((e) => (isComment(e, id) ? { type: "comment" as const, comment: next } : e))
        : current.entries.filter((e) => !isComment(e, id)),
    }));

  const showMore = async () => {
    if (!ready?.nextCursor) return;
    setLoadingMore(true);
    try {
      const page = await fetchTimeline(post.id, ready.nextCursor);
      update((current) => ({ entries: [...current.entries, ...page.entries], nextCursor: page.nextCursor }));
      if (!page.nextCursor && page.entries[0]) focusEntry(entryKey(page.entries[0]));
    } catch {
      auth.toast(labels.commentsLoadError);
    } finally {
      setLoadingMore(false);
    }
  };

  const added = (comment: PostComment) => {
    update((current) => ({
      entries: [...current.entries, { type: "comment" as const, comment }],
      count: current.count + 1,
    }));
    wash(`c${comment.id}`);
    auth.announce(labels.commentAdded);
  };

  const setHidden = async (comment: PostComment, hidden: boolean): Promise<void> => {
    try {
      const answer = await setCommentHidden(comment.id, hidden);
      replace(comment.id, answer.comment);
      setChanged(comment.id);
      setTimeout(() => setChanged((current) => (current === comment.id ? null : current)), WASH_MS);
      update((current) => ({ count: current.count + (hidden ? -1 : 1) }));
      onPost(answer.post);
      if (hidden)
        auth.toast(labels.commentHiddenToast, { label: labels.undo, run: () => void setHidden(comment, false) });
      else auth.toast(labels.commentUnhiddenToast);
      auth.announce(hidden ? labels.commentHiddenToast : labels.commentUnhiddenToast);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) auth.sessionEnded();
      else if (error instanceof ApiError && error.status === 403) auth.adminRefused();
      else auth.toast(labels.moderationFailed);
    }
  };

  const mode = config.comments;
  // What sits where the box would be.
  let box: ReactNode = null;
  const signIn =
    !auth.viewer && auth.available ? (
      <button type="button" className="ca-button" onClick={() => auth.startSignIn()}>
        {labels.signInToComment}
      </button>
    ) : null;
  if (post.commentsLocked) {
    box = (
      <div data-ca="comments-closed">
        <Lock />
        <span>{labels.commentsClosed}</span>
        {admin ? (
          <button type="button" className="ca-link-button" onClick={() => onLock(false)}>
            {labels.unlockComments}
          </button>
        ) : null}
      </div>
    );
  } else if (post.canComment) {
    box = <CommentForm postId={post.id} onAdded={added} />;
  } else if (post.hidden) {
    box = null; // Admins only, on a post nobody else sees: no box and no reasons.
  } else if (mode === "signed-in" && signIn) {
    box = (
      <div data-ca="comments-sign-in">
        <p>{fill(labels.commentsSignInBody, { app: auth.appName })}</p>
        {signIn}
      </div>
    );
  } else if (mode === "authors" || mode === "admins") {
    const note =
      mode === "authors"
        ? fill(labels.commentsAuthorsOnly, { author: post.author.displayName })
        : labels.commentsAdminsOnly;
    box = signIn ? (
      <div data-ca="comments-sign-in">
        <p data-ca="comments-note">{note}</p>
        {signIn}
      </div>
    ) : (
      <p data-ca="comments-note">{note}</p>
    );
  }

  const countText = fill(count === 1 ? labels.commentsCount.one : labels.commentsCount.other, { n: count });
  const entries = ready?.entries ?? [];
  return (
    <section data-ca="comments" aria-labelledby="ca-comments-heading">
      <h2 id="ca-comments-heading" data-ca="comments-heading" tabIndex={-1} ref={headingRef}>
        {labels.commentsHeading}
        {count ? (
          <>
            {" "}
            <span className="ca-count" aria-hidden="true">
              {count.toLocaleString()}
            </span>
            <span className="ca-visually-hidden">, {countText}</span>
          </>
        ) : null}
      </h2>
      {list.kind === "loading" ? (
        <output data-ca="loading">{labels.loading}</output>
      ) : list.kind === "error" ? (
        <div data-ca="comments-error" role="alert">
          <p>{labels.commentsLoadError}</p>
          <button type="button" className="ca-button" onClick={() => setAttempt((n) => n + 1)}>
            {labels.retry}
          </button>
        </div>
      ) : (
        <>
          {entries.length ? (
            <ol data-ca="comment-list">
              {entries.map((entry) =>
                entry.type === "event" ? (
                  <EventRow key={entryKey(entry)} event={entry.event} fresh={entryKey(entry) === fresh} />
                ) : (
                  <CommentItem
                    key={entryKey(entry)}
                    comment={entry.comment}
                    admin={admin}
                    fresh={entryKey(entry) === fresh}
                    changed={entry.comment.id === changed}
                    onHidden={(hidden) => void setHidden(entry.comment, hidden)}
                    onDelete={() => setDeleting(entry.comment)}
                  />
                ),
              )}
            </ol>
          ) : null}
          {entries.some((e) => e.type === "comment") ? null : <p data-ca="comments-empty">{labels.commentsEmpty}</p>}
        </>
      )}
      {ready?.nextCursor ? (
        <div data-ca="comments-more">
          {/* aria-disabled, not disabled: focus stays on the button while it loads. */}
          <button
            type="button"
            className="ca-button"
            onClick={() => {
              if (!loadingMore) void showMore();
            }}
            aria-disabled={loadingMore || undefined}
          >
            {labels.commentsShowMore}
          </button>
        </div>
      ) : null}
      {box}
      <DeleteSheet
        comment={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={(comment) => {
          setDeleting(null);
          replace(comment.id, null);
          if (!comment.hidden) update((current) => ({ count: current.count - 1 }));
          auth.toast(labels.commentDeletedToast);
          auth.announce(labels.commentDeletedToast);
          headingRef.current?.focus();
        }}
      />
    </section>
  );
}

function CommentItem(props: {
  comment: PostComment;
  admin: boolean;
  fresh: boolean;
  changed: boolean;
  onHidden: (hidden: boolean) => void;
  onDelete: () => void;
}) {
  const { labels } = useConfig();
  const { comment, admin } = props;
  const name = comment.author.displayName;
  const canDelete = comment.mine === true;
  return (
    <li
      data-ca="comment"
      data-entry={`c${comment.id}`}
      tabIndex={-1}
      data-admin={comment.author.admin || undefined}
      data-hidden={comment.hidden ? true : undefined}
      data-mine={comment.mine || undefined}
      data-fresh={props.fresh || undefined}
      data-changed={props.changed || undefined}
    >
      <div data-ca="comment-meta">
        <span data-ca="comment-author">{name}</span>
        {comment.author.admin ? (
          <span className="ca-admin-badge">
            <span className="ca-admin-badge-short" aria-hidden="true">
              {labels.adminBadge}
            </span>
            <span className="ca-visually-hidden">{labels.adminRole}</span>
          </span>
        ) : null}
        <time dateTime={comment.createdAt}>{formatDate(comment.createdAt)}</time>
        {comment.hidden ? <HiddenBadge /> : null}
        {admin || canDelete ? (
          <span data-ca="comment-actions">
            <Menu.Root modal={false}>
              <Menu.Trigger
                className="ca-row-action"
                aria-label={fill(labels.commentMenuFor, { name })}
                title={fill(labels.commentMenuFor, { name })}
              >
                <More />
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Positioner className="ca-menu-positioner" align="end" sideOffset={4}>
                  <Menu.Popup data-ca="admin-menu">
                    {admin ? (
                      <Menu.Item data-ca="admin-menu-item" onClick={() => props.onHidden(!comment.hidden)}>
                        {comment.hidden ? <Eye /> : <EyeOff />}
                        {comment.hidden ? labels.unhideComment : labels.hideComment}
                      </Menu.Item>
                    ) : null}
                    {canDelete ? (
                      <Menu.Item data-ca="admin-menu-item" onClick={props.onDelete}>
                        <Trash />
                        {labels.deleteCommentAction}
                      </Menu.Item>
                    ) : null}
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
          </span>
        ) : null}
      </div>
      <div data-ca="comment-body">
        {comment.body.split(/\n\s*\n/).map((paragraph, index) => (
          <p key={index}>{paragraph}</p>
        ))}
      </div>
      {comment.hidden ? (
        <p data-ca="moderation-record">
          {fill(labels.commentHiddenBy, { name: comment.hidden.by.displayName, date: formatDate(comment.hidden.at) })}
        </p>
      ) : null}
    </li>
  );
}

/** Fills {placeholders} with elements: the name, the status pill. */
function fillNodes(template: string, values: Record<string, ReactNode>) {
  return template.split(/(\{\w+\})/g).map((part, index) => {
    const key = /^\{(\w+)\}$/.exec(part)?.[1];
    return <Fragment key={index}>{key && key in values ? values[key] : part}</Fragment>;
  });
}

type TimelineLabel = Extract<keyof Labels, `timeline${string}`>;

/** Each kind of change's sentence (a label) and icon. */
const EVENT_ROWS: Record<TimelineEvent["kind"], { text: TimelineLabel; Icon: () => ReactNode }> = {
  status: { text: "timelineStatus", Icon: StatusIcon },
  comments_locked: { text: "timelineCommentsLocked", Icon: Lock },
  comments_unlocked: { text: "timelineCommentsUnlocked", Icon: Unlock },
  edited: { text: "timelineEdited", Icon: Pencil },
  hidden: { text: "timelineHidden", Icon: EyeOff },
  unhidden: { text: "timelineUnhidden", Icon: Eye },
  comment_hidden: { text: "timelineCommentHidden", Icon: EyeOff },
  comment_unhidden: { text: "timelineCommentUnhidden", Icon: Eye },
  image_removed: { text: "timelineImageRemoved", Icon: ImageIcon },
};

/** One change among the comments, as a quiet line: who did what, and when. */
function EventRow({ event, fresh }: { event: TimelineEvent; fresh: boolean }) {
  const { labels } = useConfig();
  const { text, Icon } = EVENT_ROWS[event.kind];
  return (
    <li
      data-ca="timeline-event"
      data-entry={`e${event.id}`}
      data-kind={event.kind}
      data-admin-only={event.adminOnly || undefined}
      data-fresh={fresh || undefined}
      tabIndex={-1}
    >
      {/* Rows only admins see carry the eye-off mark instead of their own icon. */}
      <span data-ca="timeline-icon">{event.adminOnly ? <EyeOff /> : <Icon />}</span>
      <span data-ca="timeline-text">
        {fillNodes(labels[text], {
          name: <span data-ca="timeline-name">{event.by.displayName}</span>,
          status: event.status ? <StatusBadge status={event.status} inSentence /> : null,
          author: event.comment?.author.displayName ?? "",
        })}
        {event.adminOnly ? <span className="ca-visually-hidden"> {labels.timelineAdminOnly}</span> : null}
      </span>
      <time dateTime={event.at}>{formatDate(event.at)}</time>
    </li>
  );
}

/** The comment box: the post sheet's field, a counter near the limit, and Comment. */
function CommentForm({ postId, onAdded }: { postId: number; onAdded: (comment: PostComment) => void }) {
  const { labels } = useConfig();
  const auth = useAuth();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [message, setMessage] = useState("");
  const [shown, setShown] = useState(0);
  const [busy, setBusy] = useState(false);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const messageRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (shown) messageRef.current?.focus();
  }, [shown]);
  const say = (text: string) => {
    setMessage(text);
    setShown((n) => n + 1);
  };
  const length = charCount(value);
  const showCount = error !== undefined || length >= COMMENT_MAX - NEAR;
  const id = "ca-comment-body";

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const body = value.trim();
    setMessage("");
    if (!body) {
      setError(labels.commentRequired);
      fieldRef.current?.focus();
      return;
    }
    if (charCount(body) > COMMENT_MAX) {
      setError(fill(labels.commentTooLong, { max: COMMENT_MAX.toLocaleString(), n: charCount(body).toLocaleString() }));
      fieldRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const comment = await addComment(postId, body);
      setValue("");
      setError(undefined);
      onAdded(comment);
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) auth.sessionEnded();
      else if (failure instanceof ApiError && failure.status === 429) {
        say(fill(labels.commentRateLimited, { wait: waitText(failure.body.retryAfter ?? 60) }));
      } else say(labels.commentFailed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form data-ca="comment-form" noValidate onSubmit={(event) => void submit(event)}>
      {message ? (
        <p className="ca-form-message" role="alert" tabIndex={-1} ref={messageRef}>
          {message}
        </p>
      ) : null}
      <div className="ca-field">
        <label htmlFor={id} className="ca-visually-hidden">
          {labels.commentLabel}
        </label>
        <textarea
          id={id}
          name="body"
          ref={fieldRef}
          rows={2}
          value={value}
          placeholder={labels.commentPlaceholder}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(event) => {
            setValue(event.target.value);
            if (error) setError(undefined);
          }}
        />
        {error || showCount ? (
          <div className="ca-field-foot">
            {error ? (
              <span className="ca-field-error" id={`${id}-error`}>
                {error}
              </span>
            ) : null}
            {showCount ? (
              <span className="ca-counter" data-over={length > COMMENT_MAX || undefined}>
                {length.toLocaleString()} / {COMMENT_MAX.toLocaleString()}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="ca-form-actions">
        {auth.viewer ? (
          <span className="ca-posting-as">{fill(labels.postingAs, { name: auth.viewer.displayName })}</span>
        ) : null}
        {/* aria-disabled, not disabled: focus stays on the button while it sends. */}
        <button type="submit" className="ca-button" data-kind="primary" aria-disabled={busy || undefined}>
          {busy ? labels.commentSending : labels.commentSubmit}
        </button>
      </div>
    </form>
  );
}

/** "Delete your comment?" with Cancel and Delete, in the board's sheet. */
function DeleteSheet(props: {
  comment: PostComment | null;
  onClose: () => void;
  onDeleted: (comment: PostComment) => void;
}) {
  const { labels } = useConfig();
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [last, setLast] = useState<PostComment | null>(null);
  if (props.comment && props.comment !== last) {
    setLast(props.comment);
    setMessage("");
  }
  const remove = async () => {
    const comment = props.comment;
    if (!comment || busy) return;
    setBusy(true);
    try {
      await deleteComment(comment.id);
      props.onDeleted(comment);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        props.onClose();
        auth.sessionEnded();
      } else setMessage(labels.deleteCommentFailed);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet
      open={props.comment !== null}
      title={labels.deleteCommentTitle}
      onClose={props.onClose}
      initialFocus={cancelRef}
    >
      <div data-ca="comment-delete">
        {message ? (
          <p className="ca-form-message" role="alert">
            {message}
          </p>
        ) : null}
        <p>{labels.deleteCommentBody}</p>
        <div className="ca-form-actions">
          <button type="button" className="ca-button" ref={cancelRef} onClick={props.onClose}>
            {labels.cancel}
          </button>
          <button type="button" className="ca-button" data-kind="primary" disabled={busy} onClick={() => void remove()}>
            {busy ? labels.deletingComment : labels.deleteComment}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
