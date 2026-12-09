// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ApiError, uploadImage } from "../api";
import { useAuth } from "../auth";
import { useConfig } from "../config-context";
import { fill } from "../format";
import { IMAGE_ACCEPT, MAX_IMAGE_SIZE_TEXT, MAX_IMAGES, prepareImage, refusal, type Refusal } from "../prepare-image";
import { Close, Plus, Retry } from "./icons";

/** One image picked in the New post sheet, from the moment it's picked until the post is made. */
export interface ImagePick {
  key: number;
  name: string;
  /** A local copy for the preview, so it shows before it uploads. */
  url: string;
  state: "uploading" | "done" | "failed";
  /** 0 to 100. */
  progress: number;
  /** The board's ID for it, once uploaded. */
  id: string | null;
}

/** A refusal or failure message; `key` ties it to a pick still in the strip. */
type Message = { key: number | null; text: string };

let nextKey = 0;

/**
 * The New post sheet's images: each uploads as soon as it's picked, with its progress, and a
 * failed one keeps its preview with Retry. `settled()` waits for the uploads under way and
 * answers the images' IDs, in order, for the post.
 */
export function useImageUploads() {
  const { labels } = useConfig();
  const auth = useAuth();
  const [picks, setPicks] = useState<ImagePick[]>([]);
  // The same list, readable after an await, and whoever waits for every upload to finish.
  const current = useRef<ImagePick[]>([]);
  const waiting = useRef<(() => void)[]>([]);
  const commit = useCallback((change: (list: ImagePick[]) => ImagePick[]) => {
    current.current = change(current.current);
    setPicks(current.current);
    if (!current.current.some((pick) => pick.state === "uploading")) {
      for (const done of waiting.current.splice(0)) done();
    }
  }, []);
  const [errors, setErrors] = useState<Message[]>([]);
  const files = useRef(new Map<number, { file: File; blob: Blob | null; abort: AbortController | null }>());
  // Images finished since the last "N images added." announcement.
  const finished = useRef(0);

  const update = useCallback(
    (key: number, change: Partial<ImagePick>) =>
      commit((list) => list.map((pick) => (pick.key === key ? { ...pick, ...change } : pick))),
    [commit],
  );
  const drop = useCallback(
    (key: number) => {
      files.current.get(key)?.abort?.abort();
      files.current.delete(key);
      const pick = current.current.find((p) => p.key === key);
      if (pick) URL.revokeObjectURL(pick.url);
      commit((list) => list.filter((p) => p.key !== key));
    },
    [commit],
  );
  const refuse = useCallback(
    (key: number | null, name: string, why: Refusal | "failed" | "full") => {
      const text = {
        heic: () => fill(labels.imageHeic, { name }),
        type: () => fill(labels.imageWrongType, { name }),
        size: () => fill(labels.imageTooLarge, { name, size: MAX_IMAGE_SIZE_TEXT }),
        failed: () => fill(labels.imageFailed, { name }),
        full: () => fill(labels.imagesTooMany, { max: MAX_IMAGES, name }),
      }[why]();
      setErrors((list) => [...list, { key, text }]);
    },
    [labels],
  );

  const upload = useCallback(
    async (key: number) => {
      const entry = files.current.get(key);
      if (!entry) return;
      const { file } = entry;
      update(key, { state: "uploading", progress: 0, id: null });
      let blob = entry.blob;
      if (!blob) {
        try {
          blob = await prepareImage(file);
        } catch {
          // The browser couldn't read it as an image (unless it was removed meanwhile).
          if (!files.current.has(key)) return;
          drop(key);
          refuse(null, file.name, "type");
          return;
        }
        // Removed while it was being resized: it never uploads.
        if (!files.current.has(key)) return;
        if (!blob) {
          drop(key);
          refuse(null, file.name, "size");
          return;
        }
        entry.blob = blob;
      }
      const abort = new AbortController();
      entry.abort = abort;
      try {
        const progress = (fraction: number) => update(key, { progress: Math.round(fraction * 100) });
        const image = await uploadImage(blob, progress, abort.signal);
        if (!files.current.has(key)) return;
        finished.current += 1;
        update(key, { state: "done", progress: 100, id: image.id });
      } catch (error) {
        if (!files.current.has(key) || abort.signal.aborted) return;
        if (error instanceof ApiError && (error.status === 413 || error.status === 415)) {
          drop(key);
          refuse(null, file.name, error.status === 413 ? "size" : "type");
          return;
        }
        if (error instanceof ApiError && error.status === 401) auth.sessionEnded();
        update(key, { state: "failed" });
        refuse(key, file.name, "failed");
      } finally {
        entry.abort = null;
      }
    },
    [auth, drop, refuse, update],
  );

  /** Adds picked, pasted or dropped files: refused ones get a message, and the rest fit up to 4. */
  const add = useCallback(
    (list: File[]) => {
      setErrors([]);
      const room = MAX_IMAGES - current.current.length;
      const added: ImagePick[] = [];
      for (const file of list) {
        const why = refusal(file) ?? (added.length >= room ? "full" : null);
        if (why) {
          refuse(null, file.name, why);
          continue;
        }
        const key = ++nextKey;
        files.current.set(key, { file, blob: null, abort: null });
        added.push({ key, name: file.name, url: URL.createObjectURL(file), state: "uploading", progress: 0, id: null });
      }
      if (!added.length) return;
      commit((picked) => [...picked, ...added]);
      for (const pick of added) void upload(pick.key);
    },
    [commit, refuse, upload],
  );

  const remove = useCallback(
    (key: number) => {
      const pick = current.current.find((p) => p.key === key);
      drop(key);
      setErrors((list) => list.filter((e) => e.key !== key));
      if (pick) auth.announce(fill(labels.imageRemoved, { name: pick.name }));
    },
    [auth, drop, labels],
  );

  const retry = useCallback(
    (key: number) => {
      setErrors((list) => list.filter((e) => e.key !== key));
      void upload(key);
    },
    [upload],
  );

  /** The post refused the uploaded images (they expired, say): each must upload again. */
  const expire = useCallback(
    () => commit((list) => list.map((pick) => ({ ...pick, state: "failed", id: null }))),
    [commit],
  );

  const reset = useCallback(() => {
    for (const entry of files.current.values()) entry.abort?.abort();
    files.current.clear();
    for (const pick of current.current) URL.revokeObjectURL(pick.url);
    commit(() => []);
    setErrors([]);
  }, [commit]);

  /** Waits for the uploads under way, then answers the images' IDs in order, or null when one failed. */
  const settled = useCallback(async () => {
    if (current.current.some((pick) => pick.state === "uploading")) {
      await new Promise<void>((done) => waiting.current.push(done));
    }
    const list = current.current;
    return list.some((pick) => pick.state === "failed") ? null : list.flatMap((pick) => (pick.id ? [pick.id] : []));
  }, []);

  const uploading = picks.some((pick) => pick.state === "uploading");
  // "2 images added." once a batch has finished uploading.
  useEffect(() => {
    if (uploading || finished.current === 0) return;
    const n = finished.current;
    finished.current = 0;
    auth.announce(fill(n === 1 ? labels.imagesAdded.one : labels.imagesAdded.other, { n }));
  }, [uploading, auth, labels]);

  return {
    picks,
    errors: errors.map((e) => e.text),
    uploading,
    failed: picks.some((pick) => pick.state === "failed"),
    add,
    remove,
    retry,
    expire,
    reset,
    settled,
  };
}

export type ImageUploads = ReturnType<typeof useImageUploads>;

/** The files of a drop, a paste or the picker. */
export const imageFiles = (list: FileList | null | undefined) => [...(list ?? [])];
const hasFiles = (event: DragEvent) => Boolean(event.dataTransfer?.types.includes("Files"));

/**
 * The New post sheet's Images field: "Add images", a strip of square previews with remove (×)
 * and Retry, upload progress, and every refusal in an alert list. Files dropped on it are added.
 */
export function ImageField({ uploads, onChange }: { uploads: ImageUploads; onChange: () => void }) {
  const { labels } = useConfig();
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLFieldSetElement>(null);
  const [dragging, setDragging] = useState(false);
  const focusNext = useRef<string | null>(null);
  const { picks, errors } = uploads;
  const full = picks.length >= MAX_IMAGES;

  // Focus follows removals (the next ×, then the previous ×, then Add images), and moves to the
  // newest image's × when an add fills the last place and Add images goes away.
  useLayoutEffect(() => {
    const target = focusNext.current;
    if (!target) return;
    focusNext.current = null;
    root.current?.querySelector<HTMLElement>(target)?.focus();
  });

  const add = (files: File[]) => {
    if (!files.length) return;
    const addButton = root.current?.querySelector('[data-ca="image-add"]');
    const wasFocused = Boolean(addButton) && document.activeElement === addButton;
    uploads.add(files);
    onChange();
    if (wasFocused) {
      focusNext.current = '[data-ca="image-add"], [data-ca="image-picks"] > li:last-child .ca-pick-remove';
    }
  };
  const remove = (key: number) => {
    const index = picks.findIndex((p) => p.key === key);
    const next = picks[index + 1] ?? picks[index - 1];
    focusNext.current = next ? `[data-key="${next.key}"] .ca-pick-remove` : '[data-ca="image-add"]';
    uploads.remove(key);
    onChange();
  };

  // Files dropped on the field are added; while they're dragged over it, it tints.
  const addLatest = useRef(add);
  useEffect(() => {
    addLatest.current = add;
  });
  useEffect(() => {
    const field = root.current;
    if (!field) return;
    const over = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      setDragging(true);
    };
    const leave = (event: DragEvent) => {
      if (!field.contains(event.relatedTarget as Node | null)) setDragging(false);
    };
    const dropped = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(false);
      addLatest.current(imageFiles(event.dataTransfer?.files));
    };
    // A file dropped anywhere else while the sheet is open would make the browser open it in
    // place of the board, losing the draft: the page refuses it instead.
    const refuseDrop = (event: DragEvent) => {
      if (!hasFiles(event) || event.defaultPrevented) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
    };
    const events = { dragenter: over, dragover: over, dragleave: leave, drop: dropped };
    for (const [name, listener] of Object.entries(events)) field.addEventListener(name, listener as EventListener);
    for (const name of ["dragover", "drop"]) window.addEventListener(name, refuseDrop as EventListener);
    return () => {
      for (const [name, listener] of Object.entries(events)) field.removeEventListener(name, listener as EventListener);
      for (const name of ["dragover", "drop"]) window.removeEventListener(name, refuseDrop as EventListener);
    };
  }, []);

  const hint = dragging ? (
    labels.imagesDrop
  ) : full ? (
    fill(labels.imagesFull, { max: MAX_IMAGES })
  ) : (
    <>
      {fill(labels.imagesHint, { max: MAX_IMAGES, size: MAX_IMAGE_SIZE_TEXT })}
      <span className="ca-image-hint-paste"> {labels.imagesPasteHint}</span>
    </>
  );

  return (
    <fieldset
      ref={root}
      className="ca-field"
      data-ca="image-field"
      data-dragover={dragging || undefined}
      aria-labelledby="ca-post-images-label"
      aria-describedby={errors.length ? "ca-post-images-hint ca-post-images-errors" : "ca-post-images-hint"}
    >
      <div className="ca-image-field-head">
        <span className="ca-field-label" id="ca-post-images-label">
          {labels.imagesLabel} <span>({labels.optional})</span>
        </span>
        {full ? null : (
          <button
            type="button"
            className="ca-button"
            data-kind="quiet"
            data-ca="image-add"
            onClick={() => input.current?.click()}
          >
            <Plus />
            {labels.addImages}
          </button>
        )}
        <input
          ref={input}
          type="file"
          hidden
          multiple
          accept={IMAGE_ACCEPT}
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => {
            const files = imageFiles(event.target.files);
            event.target.value = "";
            add(files);
          }}
        />
      </div>
      <ul data-ca="image-picks" aria-label={labels.imagesLabel}>
        {picks.map((pick) => (
          <li key={pick.key} data-key={pick.key}>
            <div data-ca="image-pick" data-state={pick.state}>
              <img src={pick.url} alt="" />
              {pick.state === "uploading" ? (
                <progress
                  className="ca-pick-progress"
                  value={pick.progress}
                  max={100}
                  aria-label={fill(labels.imageUploading, { percent: pick.progress })}
                />
              ) : null}
              {pick.state === "failed" ? (
                <button
                  type="button"
                  className="ca-pick-retry"
                  aria-label={fill(labels.retryUploadFor, { name: pick.name })}
                  onClick={() => {
                    // Retry goes away as the upload restarts; focus moves to this image's ×.
                    focusNext.current = `[data-key="${pick.key}"] .ca-pick-remove`;
                    uploads.retry(pick.key);
                    onChange();
                  }}
                >
                  <Retry />
                  {labels.retryUpload}
                </button>
              ) : null}
              <button
                type="button"
                className="ca-pick-remove"
                aria-label={fill(labels.removeImage, { name: pick.name })}
                onClick={() => remove(pick.key)}
              >
                <Close />
              </button>
            </div>
          </li>
        ))}
      </ul>
      <p className="ca-image-hint" id="ca-post-images-hint">
        {hint}
      </p>
      <ul className="ca-image-errors" id="ca-post-images-errors" role="alert">
        {errors.map((text, index) => (
          <li key={index} className="ca-field-error">
            {text}
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
