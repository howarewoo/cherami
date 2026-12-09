// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { useLayoutEffect, useRef, useState } from "react";
import { ApiError, vote } from "../api";
import { useAuth } from "../auth";
import { useConfig } from "../config-context";
import { durationMs, fill, votesWord } from "../format";
import { ArrowUp } from "./icons";
import { VoteCount } from "./parts";

interface VotePost {
  id: number;
  title: string;
  voteCount: number;
  voted?: boolean;
  /** Hidden posts (seen only by admins) keep their count but can't be voted on. */
  hidden?: boolean;
}

/** A number that rolls up or down when it changes; instant under reduced motion. */
function RollingNumber({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const previous = useRef(value);
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = value;
    const element = ref.current;
    if (from === value || !element || typeof element.animate !== "function") return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const style = getComputedStyle(element);
    const duration = durationMs(style.getPropertyValue("--ca-motion-duration-count"));
    if (duration <= 0) return;
    const easing = style.getPropertyValue("--ca-motion-ease").trim() || "ease-out";
    const direction = value > from ? 1 : -1;
    const old = document.createElement("span");
    old.textContent = from.toLocaleString();
    old.setAttribute("aria-hidden", "true");
    element.appendChild(old);
    old
      .animate(
        [
          { transform: "none", opacity: 1 },
          { transform: `translateY(${-60 * direction}%)`, opacity: 0 },
        ],
        {
          duration,
          easing,
          fill: "forwards",
        },
      )
      .finished.then(
        () => old.remove(),
        () => old.remove(),
      );
    element.firstElementChild?.animate(
      [
        { transform: `translateY(${60 * direction}%)`, opacity: 0 },
        { transform: "none", opacity: 1 },
      ],
      { duration, easing },
    );
  }, [value]);
  return (
    <span className="ca-roll" ref={ref}>
      <span>{value.toLocaleString()}</span>
    </span>
  );
}

/**
 * The vote toggle. A visitor without a session gets the sign-in sheet, and the vote is applied
 * when they come back signed in. The count changes at once and rolls back if the server refuses.
 */
export function VoteButton({
  post,
  size = "box",
  withWord = false,
}: {
  post: VotePost;
  size?: "box" | "pill";
  withWord?: boolean;
}) {
  const { labels } = useConfig();
  const auth = useAuth();
  // Local changes apply until the post itself changes (a reload brings the server's numbers).
  const source = `${post.voteCount} ${post.voted}`;
  const [local, setLocal] = useState<{ source: string; voted: boolean; count: number } | null>(null);
  const state = local?.source === source ? local : { voted: post.voted ?? false, count: post.voteCount };
  const setState = (next: { voted: boolean; count: number }) => setLocal({ source, ...next });
  const [busy, setBusy] = useState(false);

  if (!auth.available || post.hidden)
    return <VoteCount count={post.voteCount} size={size === "pill" ? "inline" : "box"} />;
  const voted = auth.viewer !== null && state.voted;

  const toggle = async () => {
    if (!auth.viewer) {
      auth.promptSignIn("vote", { vote: post.id });
      return;
    }
    if (busy) return;
    const before = state;
    const next = { voted: !before.voted, count: before.count + (before.voted ? -1 : 1) };
    setState(next);
    setBusy(true);
    try {
      const result = await vote(post.id, next.voted);
      setState({ voted: result.voted, count: result.voteCount });
      auth.notePostOrVote();
      auth.announce(fill(result.voted ? labels.voted : labels.unvoted, { n: result.voteCount }));
    } catch (error) {
      setState(before);
      if (error instanceof ApiError && error.status === 401) auth.sessionEnded();
      else auth.toast(error instanceof ApiError && error.status === 429 ? labels.voteRateLimited : labels.voteFailed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      data-ca="vote"
      data-size={size}
      aria-pressed={voted}
      aria-busy={busy || undefined}
      onClick={() => void toggle()}
    >
      <ArrowUp />
      <span className="ca-visually-hidden">
        {labels.voteFor} {post.title},{" "}
      </span>
      <RollingNumber value={state.count} />
      <span className="ca-visually-hidden"> {votesWord(labels, state.count)}</span>
      {withWord ? (
        <span className="ca-vote-word" aria-hidden="true">
          {votesWord(labels, state.count)}
        </span>
      ) : null}
    </button>
  );
}
