// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { useEffect, useRef, useState } from "react";
import type { Status } from "../../config/types";
import { fetchPost, NotFoundError, type PostDetail, type PostImage } from "../api";
import { useAuth } from "../auth";
import { useConfig } from "../config-context";
import { fill, formatDate, votesWord } from "../format";
import { Comments } from "./Comments";
import { ChevronLeft, Eye } from "./icons";
import { Link } from "./Link";
import { ModerationRecord, PostMenu, useImageRemoval, useModerate } from "./Moderation";
import { PostImages } from "./PostImages";
import { StatusBadge } from "./parts";
import { PostSheet } from "./PostSheet";
import { VoteButton } from "./Vote";

type State = { kind: "loading" } | { kind: "missing" } | { kind: "error" } | { kind: "ready"; post: PostDetail };

export function PostPage({
  id,
  backHref,
  navigate,
}: {
  id: number;
  backHref: string;
  navigate: (href: string) => void;
}) {
  const config = useConfig();
  const { labels } = config;
  const auth = useAuth();
  const { generation } = auth;
  const admin = auth.viewer?.admin === true;
  const moderate = useModerate();
  const imageRemoval = useImageRemoval();
  const [changed, setChanged] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const moreButton = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const request = `${id} ${attempt} ${generation}`;
  const [result, setResult] = useState<{ request: string; state: State }>({ request: "", state: { kind: "loading" } });
  // Signing in or out reloads the post in place (for the viewer's vote) without a loading flash.
  const sameId = result.request.split(" ")[0] === String(id);
  const state: State =
    result.request === request || (sameId && result.state.kind === "ready") ? result.state : { kind: "loading" };

  useEffect(() => {
    const controller = new AbortController();
    fetchPost(id, controller.signal)
      .then((post) => setResult({ request, state: { kind: "ready", post } }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setResult({ request, state: { kind: error instanceof NotFoundError ? "missing" : "error" } });
      });
    return () => controller.abort();
  }, [id, request]);

  const back = (
    <Link data-ca="post-back" href={backHref} navigate={navigate}>
      <ChevronLeft />
      {labels.backToBoard}
    </Link>
  );

  if (state.kind === "loading") {
    return (
      <div className="ca-page">
        {back}
        <output data-ca="loading">{labels.loading}</output>
      </div>
    );
  }
  if (state.kind === "missing") return <NotFound backHref={backHref} navigate={navigate} />;
  if (state.kind === "error") {
    return (
      <div className="ca-page">
        {back}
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

  const { post } = state;
  // A hidden post stays here for an admin, with a notice; anyone else would get "not found".
  const update = (next: typeof post) => {
    setResult((current) => ({ ...current, state: { kind: "ready", post: next } }));
    setChanged(true);
    setTimeout(() => setChanged(false), 1600);
  };
  const show = (next: typeof post) => setResult((current) => ({ ...current, state: { kind: "ready", post: next } }));
  // An admin removes one image: gone at once, with Undo in the toast. Its file is deleted later.
  const removeImage = async (image: PostImage) => {
    const updated = await imageRemoval(post.id, image.id, true);
    if (!updated) return false;
    show(updated);
    auth.toast(labels.imageRemovedToast, { label: labels.undo, run: () => void restoreImage(image) });
    auth.announce(labels.imageRemovedToast);
    return true;
  };
  const restoreImage = async (image: PostImage) => {
    const updated = await imageRemoval(post.id, image.id, false);
    if (!updated) return;
    show(updated);
    auth.toast(labels.imageRestoredToast);
    auth.announce(labels.imageRestoredToast);
    // Focus goes to the restored image's More (⋯), where the removal started.
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[data-image-id="${image.id}"] .ca-row-action`)?.focus(),
    );
  };
  const changeStatus = async (next: Status) => {
    const updated = await moderate(post.id, { status: next });
    if (!updated) return;
    update(updated);
    auth.announce(fill(labels.statusChanged, { status: labels.statuses[next] }));
  };
  // With comments on, an admin locks or unlocks them from the post's More menu or the closed line.
  const commentsOn = Boolean(config.comments);
  const setLocked = async (locked: boolean): Promise<void> => {
    const updated = await moderate(post.id, { commentsLocked: locked });
    if (!updated) return;
    show(updated);
    if (locked) auth.toast(labels.commentsLockedToast, { label: labels.undo, run: () => void setLocked(false) });
    else auth.toast(labels.commentsUnlockedToast);
    auth.announce(locked ? labels.commentsLockedToast : labels.commentsUnlockedToast);
  };
  const setHidden = async (hidden: boolean): Promise<void> => {
    const updated = await moderate(post.id, { hidden });
    if (!updated) return;
    update(updated);
    if (hidden) auth.toast(labels.hiddenToast, { label: labels.undo, run: () => void setHidden(false) });
    else auth.toast(labels.unhiddenToast);
    auth.announce(hidden ? labels.hiddenToast : labels.unhiddenToast);
  };

  return (
    <div className="ca-page">
      <article data-ca="post" data-status={post.status} data-changed={changed || undefined}>
        {admin ? (
          <div className="ca-post-top" ref={moreButton}>
            {back}
            <PostMenu
              post={post}
              onStatus={(next) => void changeStatus(next)}
              onEdit={() => setEditOpen(true)}
              onHidden={(hidden) => void setHidden(hidden)}
              {...(commentsOn
                ? { comments: { locked: post.commentsLocked === true, onLock: (locked) => void setLocked(locked) } }
                : {})}
            />
          </div>
        ) : (
          back
        )}
        {admin && post.hidden ? (
          <output data-ca="notice" data-tone="hidden">
            <h2>{labels.hiddenNoticeTitle}</h2>
            <p>
              {fill(post.voteCount === 1 ? labels.hiddenNoticeBody.one : labels.hiddenNoticeBody.other, {
                n: post.voteCount.toLocaleString(),
                votes: votesWord(labels, post.voteCount),
              })}
            </p>
            <div className="ca-notice-actions">
              <button type="button" className="ca-button" onClick={() => void setHidden(false)}>
                <Eye />
                {labels.unhidePost}
              </button>
            </div>
          </output>
        ) : null}
        <div className="ca-post-grid" data-vote="trail">
          <div className="ca-post-main">
            <div className="ca-post-headline">
              <StatusBadge status={post.status} />
              <h1 tabIndex={-1}>{post.title}</h1>
              <div data-ca="post-meta">
                <span className="ca-post-votes-inline">
                  <VoteButton post={post} size="pill" />
                </span>
                <span>
                  <span className="ca-visually-hidden">{labels.postedBy} </span>
                  {post.author.displayName}
                </span>
                <time dateTime={post.createdAt}>{formatDate(post.createdAt)}</time>
              </div>
              {/* With comments on, the timeline under the post shows every change instead. */}
              {admin && !commentsOn ? <ModerationRecord post={post} edited /> : null}
            </div>
            {post.details ? (
              <div data-ca="post-details">
                {post.details.split(/\n\s*\n/).map((paragraph, index) => (
                  <p key={index}>{paragraph}</p>
                ))}
              </div>
            ) : null}
            {post.images?.length ? <PostImages images={post.images} admin={admin} onRemove={removeImage} /> : null}
          </div>
          <VoteButton post={post} withWord />
        </div>
      </article>
      {commentsOn ? <Comments post={post} onPost={show} onLock={(locked) => void setLocked(locked)} /> : null}
      {admin ? (
        <PostSheet
          open={editOpen}
          editing={post}
          onClose={() => setEditOpen(false)}
          onPosted={(updated) => {
            setEditOpen(false);
            update(updated);
            auth.toast(labels.saved);
          }}
          returnFocus={() => moreButton.current?.querySelector<HTMLElement>(".ca-row-action") ?? null}
        />
      ) : null}
    </div>
  );
}

export function NotFound({ backHref, navigate }: { backHref: string; navigate: (href: string) => void }) {
  const { labels } = useConfig();
  return (
    <div className="ca-page">
      <div data-ca="not-found">
        <h1 tabIndex={-1}>{labels.notFoundTitle}</h1>
        <p>{labels.notFoundBody}</p>
        <p>
          <Link href={backHref} navigate={navigate}>
            {labels.backToBoard}
          </Link>
        </p>
      </div>
    </div>
  );
}
