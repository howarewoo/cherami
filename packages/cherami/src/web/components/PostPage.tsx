import { useEffect, useState } from "react";
import { fetchPost, NotFoundError, type PostDetail } from "../api";
import { useConfig } from "../config-context";
import { formatDate } from "../format";
import { ChevronLeft } from "./icons";
import { Link } from "./Link";
import { StatusBadge, VoteCount } from "./parts";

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
  const { labels } = useConfig();
  const [attempt, setAttempt] = useState(0);
  const request = `${id} ${attempt}`;
  const [result, setResult] = useState<{ request: string; state: State }>({ request: "", state: { kind: "loading" } });
  const state: State = result.request === request ? result.state : { kind: "loading" };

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
  return (
    <div className="ca-page">
      <article data-ca="post" data-status={post.status}>
        {back}
        <div className="ca-post-grid">
          <div className="ca-post-main">
            <div className="ca-post-headline">
              <StatusBadge status={post.status} />
              <h1 tabIndex={-1}>{post.title}</h1>
              <div data-ca="post-meta">
                <span className="ca-post-votes-inline">
                  <VoteCount count={post.voteCount} size="inline" />
                </span>
                <span>
                  <span className="ca-visually-hidden">{labels.postedBy} </span>
                  {post.author.displayName}
                </span>
                <time dateTime={post.createdAt}>{formatDate(post.createdAt)}</time>
              </div>
            </div>
            {post.details ? (
              <div data-ca="post-details">
                {post.details.split(/\n\s*\n/).map((paragraph, index) => (
                  <p key={index}>{paragraph}</p>
                ))}
              </div>
            ) : null}
          </div>
          <VoteCount count={post.voteCount} />
        </div>
      </article>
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
