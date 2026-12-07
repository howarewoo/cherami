import { useRef, useState, type FormEvent } from "react";
import { ApiError, createPost, type PostDetail } from "../api";
import { useAuth } from "../auth";
import { useConfig } from "../config-context";
import { charCount, fill, waitText } from "../format";
import { Sheet } from "./Sheet";

// Matches the server's limits (src/worker/posts.ts) and the D1 checks.
const LIMITS = { title: 120, details: 5000 } as const;
// The counter appears this close to the limit.
const NEAR = { title: 20, details: 500 } as const;

type Field = keyof typeof LIMITS;
type Errors = Partial<Record<Field, string>>;

/** The New post sheet: title and optional details. A new post goes live at once. */
export function PostSheet(props: {
  open: boolean;
  onClose: () => void;
  onPosted: (post: PostDetail) => void;
  returnFocus: () => HTMLElement | null | false;
}) {
  const { labels } = useConfig();
  const auth = useAuth();
  const [values, setValues] = useState({ title: "", details: "" });
  const [errors, setErrors] = useState<Errors>({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const detailsRef = useRef<HTMLTextAreaElement>(null);

  const validate = (): Errors => {
    const found: Errors = {};
    const title = values.title.replace(/\s+/g, " ").trim();
    const details = values.details.trim();
    if (!title) found.title = labels.titleRequired;
    else if (charCount(title) > LIMITS.title) {
      found.title = fill(labels.titleTooLong, { max: LIMITS.title, n: charCount(title) });
    }
    if (charCount(details) > LIMITS.details) {
      found.details = fill(labels.detailsTooLong, {
        max: LIMITS.details.toLocaleString(),
        n: charCount(details).toLocaleString(),
      });
    }
    return found;
  };

  const focusFirstError = (found: Errors) => {
    if (found.title) titleRef.current?.focus();
    else if (found.details) detailsRef.current?.focus();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const found = validate();
    setErrors(found);
    setMessage("");
    if (found.title || found.details) {
      focusFirstError(found);
      return;
    }
    setBusy(true);
    try {
      const post = await createPost(values);
      setValues({ title: "", details: "" });
      props.onPosted(post);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        props.onClose();
        auth.sessionEnded();
      } else if (error instanceof ApiError && error.status === 429) {
        setMessage(fill(labels.postRateLimited, { wait: waitText(error.body.retryAfter ?? 60) }));
      } else {
        setMessage(labels.postFailed);
      }
    } finally {
      setBusy(false);
    }
  };

  const field = (name: Field) => {
    const value = values[name];
    const length = charCount(value);
    const error = errors[name];
    const showCount = error !== undefined || length >= LIMITS[name] - NEAR[name];
    const id = `ca-post-${name}`;
    const shared = {
      id,
      name,
      value,
      placeholder: name === "title" ? labels.titlePlaceholder : labels.detailsPlaceholder,
      "aria-invalid": error ? true : undefined,
      "aria-describedby": error ? `${id}-error` : undefined,
      onChange: (event: { target: { value: string } }) => {
        setValues((v) => ({ ...v, [name]: event.target.value }));
        // An error clears once the field is edited; the next Post checks again.
        if (error) setErrors((e) => ({ ...e, [name]: undefined }));
      },
    };
    return (
      <div className="ca-field">
        <label htmlFor={id}>
          {name === "title" ? (
            labels.titleLabel
          ) : (
            <>
              {labels.detailsLabel} <span>({labels.optional})</span>
            </>
          )}
        </label>
        {name === "title" ? (
          <input {...shared} ref={titleRef} autoComplete="off" enterKeyHint="next" />
        ) : (
          <textarea {...shared} ref={detailsRef} rows={4} />
        )}
        {error || showCount ? (
          <div className="ca-field-foot">
            {error ? (
              <span className="ca-field-error" id={`${id}-error`}>
                {error}
              </span>
            ) : null}
            {showCount ? (
              <span className="ca-counter" data-over={length > LIMITS[name] || undefined}>
                {length.toLocaleString()} / {LIMITS[name].toLocaleString()}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <Sheet
      open={props.open}
      title={labels.newPostTitle}
      onClose={props.onClose}
      initialFocus={titleRef}
      finalFocus={props.returnFocus}
    >
      <form data-ca="post-form" noValidate onSubmit={(event) => void submit(event)}>
        {message ? (
          <p className="ca-form-message" role="alert">
            {message}
          </p>
        ) : null}
        {field("title")}
        {field("details")}
        <div className="ca-form-actions">
          {auth.viewer ? (
            <span className="ca-posting-as">{fill(labels.postingAs, { name: auth.viewer.displayName })}</span>
          ) : null}
          <button type="button" className="ca-button" data-kind="quiet" onClick={props.onClose}>
            {labels.cancel}
          </button>
          <button type="submit" className="ca-button" data-kind="primary" disabled={busy}>
            {busy ? labels.posting : labels.post}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
