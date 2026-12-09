// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { Dialog } from "@base-ui/react/dialog";
import { Menu } from "@base-ui/react/menu";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import type { PostImage } from "../api";
import { useAuth } from "../auth";
import { onBoard } from "../base";
import { useConfig } from "../config-context";
import { durationMs, fill } from "../format";
import { ChevronLeft, ChevronRight, Close, Expand, More, Trash } from "./icons";

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The post page's images: one row of previews at one height, each at its own shape and sized
 * from its stored width and height before it loads, scrolling sideways when they don't fit. The
 * side with more fades out; with a pointer on wider screens, ‹ › scroll the row. Each preview
 * opens the enlarged view, and admins get a More (⋯) menu on each to open or remove it.
 */
export function PostImages(props: {
  images: PostImage[];
  admin: boolean;
  /** Removes an image; resolves to whether it was removed. */
  onRemove: (image: PostImage) => Promise<boolean>;
}) {
  const { labels } = useConfig();
  const { images } = props;
  const n = images.length;
  const root = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState<number | null>(null);
  // The image the enlarged view last showed, for focus on close.
  const lastShown = useRef(0);
  const show = (i: number) => {
    lastShown.current = i;
    setOpen(i);
  };
  // Where focus goes once the row has re-rendered after a removal.
  const focusAfter = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    focusAfter.current?.();
    focusAfter.current = null;
  });

  // Marks which ends of the row have more previews, for the fade and the ‹ › buttons.
  const ends = useCallback(() => {
    const row = root.current;
    const list = track.current;
    if (!row || !list) return;
    const start = Math.abs(list.scrollLeft) > 1;
    const end = Math.abs(list.scrollLeft) + list.clientWidth < list.scrollWidth - 1;
    row.toggleAttribute("data-more-start", start);
    row.toggleAttribute("data-more-end", end);
  }, []);
  useLayoutEffect(ends);
  useEffect(() => {
    const list = track.current;
    if (!list || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(ends);
    observer.observe(list);
    list.addEventListener("scroll", ends, { passive: true });
    return () => {
      observer.disconnect();
      list.removeEventListener("scroll", ends);
    };
  }, [ends]);

  // After a removal, the previews after it slide left into the gap (transform only). Positions are
  // taken within the row, and only a change in which images there are moves anything.
  const before = useRef({ ids: "", left: new Map<string, number>() });
  useLayoutEffect(() => {
    const list = track.current;
    if (!list) return;
    const ids = images.map((image) => image.id).join(" ");
    const changed = ids !== before.current.ids;
    const origin = list.getBoundingClientRect().left - list.scrollLeft;
    const now = new Map<string, number>();
    const style = getComputedStyle(list);
    const duration = durationMs(style.getPropertyValue("--ca-motion-duration"));
    const easing = style.getPropertyValue("--ca-motion-ease").trim() || "ease-out";
    for (const item of list.querySelectorAll<HTMLElement>("[data-image-id]")) {
      const left = item.getBoundingClientRect().left - origin;
      now.set(item.dataset.imageId!, left);
      const was = before.current.left.get(item.dataset.imageId!);
      if (!changed || was === undefined || was === left || reducedMotion()) continue;
      if (typeof item.animate !== "function") continue;
      item.animate([{ transform: `translateX(${was - left}px)` }, { transform: "none" }], { duration, easing });
    }
    before.current = { ids, left: now };
  });

  // Removing fades the preview out, then the ones after it slide into the gap. Focus moves to the
  // next image's More (⋯), or the previous one's, or the post's title when none is left.
  const remove = async (image: PostImage, i: number) => {
    const figure = track.current?.querySelector(`[data-image-id="${image.id}"] [data-ca="post-image"]`);
    figure?.setAttribute("data-leaving", "");
    const duration = figure
      ? durationMs(getComputedStyle(figure).getPropertyValue("--ca-motion-duration-feedback"))
      : 0;
    if (!reducedMotion() && duration > 0) await new Promise((done) => setTimeout(done, duration));
    const neighbour = images[i + 1] ?? images[i - 1];
    focusAfter.current = () => {
      const chip =
        neighbour && track.current?.querySelector<HTMLElement>(`[data-image-id="${neighbour.id}"] .ca-row-action`);
      (chip ?? document.querySelector<HTMLElement>('[data-ca="post"] h1'))?.focus();
    };
    if (!(await props.onRemove(image))) {
      focusAfter.current = null;
      figure?.removeAttribute("data-leaving");
    }
  };

  const preview = (i: number) => track.current?.querySelectorAll<HTMLElement>(".ca-image-open")[i] ?? null;
  const reveal = (element: Element | null | undefined) =>
    element?.closest("li")?.scrollIntoView({ block: "nearest", inline: "nearest" });

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const buttons = [...(track.current?.querySelectorAll<HTMLElement>(".ca-image-open") ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    if (at === -1) return;
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const next = buttons[at + ((event.key === "ArrowRight") !== rtl ? 1 : -1)];
    if (!next) return;
    event.preventDefault();
    next.focus({ preventScroll: true });
    reveal(next);
  };

  const scrollBy = (direction: number) => {
    const list = track.current;
    if (!list) return;
    const rtl = getComputedStyle(list).direction === "rtl";
    list.scrollBy({
      left: direction * (rtl ? -1 : 1) * list.clientWidth * 0.8,
      behavior: reducedMotion() ? "instant" : "smooth",
    });
  };

  if (!n) return null;
  return (
    <section data-ca="post-images" aria-labelledby="ca-images-heading">
      <h2 className="ca-visually-hidden" id="ca-images-heading">
        {labels.imagesHeading}
      </h2>
      <div data-ca="image-previews" ref={root}>
        <ul className="ca-previews-track" ref={track} aria-label={labels.imagesHeading}>
          {images.map((image, i) => (
            <li key={image.id} data-image-id={image.id}>
              <figure data-ca="post-image" style={{ aspectRatio: `${image.width} / ${image.height}` }}>
                <button
                  type="button"
                  className="ca-image-open"
                  aria-label={fill(labels.openImage, { i: i + 1, n })}
                  aria-haspopup="dialog"
                  onClick={() => show(i)}
                  onKeyDown={onKeyDown}
                  onFocus={(event) => reveal(event.currentTarget)}
                >
                  <img src={onBoard(image.url)} alt="" width={image.width} height={image.height} decoding="async" />
                </button>
                {props.admin ? (
                  <div data-ca="image-admin">
                    <ImageMenu index={i} count={n} onOpen={() => show(i)} onRemove={() => void remove(image, i)} />
                  </div>
                ) : null}
              </figure>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="ca-previews-scroll"
          data-dir="prev"
          tabIndex={-1}
          aria-hidden="true"
          onClick={() => scrollBy(-1)}
        >
          <ChevronLeft />
        </button>
        <button
          type="button"
          className="ca-previews-scroll"
          data-dir="next"
          tabIndex={-1}
          aria-hidden="true"
          onClick={() => scrollBy(1)}
        >
          <ChevronRight />
        </button>
      </div>
      <ImageViewer
        images={images}
        index={open}
        onIndex={show}
        onClose={() => setOpen(null)}
        returnFocus={() => {
          const button = preview(lastShown.current);
          reveal(button);
          return button;
        }}
      />
    </section>
  );
}

/** An admin's More (⋯) menu for one image: open it full size, or remove it. */
function ImageMenu(props: { index: number; count: number; onOpen: () => void; onRemove: () => void }) {
  const { labels } = useConfig();
  const name = fill(labels.imageMenuFor, { i: props.index + 1 });
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <Menu.Root
      modal={false}
      onOpenChange={(open) => {
        // The menu opens with its image in full view, not under the row's edge.
        if (open) trigger.current?.closest("li")?.scrollIntoView({ block: "nearest", inline: "nearest" });
      }}
    >
      <Menu.Trigger className="ca-row-action" aria-label={name} title={name} ref={trigger}>
        <More />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="ca-menu-positioner" align="end" sideOffset={4}>
          <Menu.Popup data-ca="admin-menu" aria-label={name}>
            <div className="ca-menu-label" aria-hidden="true">
              {fill(labels.viewerTitle, { i: props.index + 1, n: props.count })}
            </div>
            <Menu.Item data-ca="admin-menu-item" onClick={props.onOpen}>
              <Expand />
              {labels.openFullSize}
            </Menu.Item>
            <Menu.Separator className="ca-menu-separator" />
            <Menu.Item data-ca="admin-menu-item" onClick={props.onRemove}>
              <Trash />
              {labels.removeImageAction}
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

/**
 * The enlarged view: one image over the page, with ‹ "2 of 4" › and Close. ←/→ move between
 * images; Escape, Close or a click beside the image closes it, and focus returns to the preview
 * of the image last shown. No swipe: on phones the row itself scrolls by touch.
 */
function ImageViewer(props: {
  images: PostImage[];
  index: number | null;
  onIndex: (index: number) => void;
  onClose: () => void;
  returnFocus: () => HTMLElement | null;
}) {
  const { labels } = useConfig();
  const auth = useAuth();
  const close = useRef<HTMLButtonElement>(null);
  const n = props.images.length;
  // A click beside the image closes the view, as Close and Escape do.
  const { onClose } = props;
  const [stageElement, setStageElement] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!stageElement) return;
    const beside = (event: MouseEvent) => {
      if (event.target === stageElement) onClose();
    };
    stageElement.addEventListener("click", beside);
    return () => stageElement.removeEventListener("click", beside);
  }, [stageElement, onClose]);
  // Keeps the last image while the view closes.
  const [shown, setShown] = useState(0);
  if (props.index !== null && props.index !== shown && props.index < n) setShown(props.index);
  const i = Math.min(shown, n - 1);
  const image = props.images[i];

  const go = (step: number) => {
    const next = i + step;
    if (next < 0 || next >= n) return;
    props.onIndex(next);
    auth.announce(fill(labels.viewerTitle, { i: next + 1, n }));
  };

  if (!image) return null;
  return (
    <Dialog.Root
      open={props.index !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Popup
          data-ca="image-viewer"
          aria-label={fill(labels.viewerTitle, { i: i + 1, n })}
          initialFocus={close}
          finalFocus={() => props.returnFocus() ?? true}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
              go((event.key === "ArrowRight") !== rtl ? 1 : -1);
            }
          }}
        >
          <div className="ca-viewer-bar">
            {n > 1 ? (
              <div className="ca-viewer-nav">
                <button
                  type="button"
                  className="ca-icon-button"
                  aria-label={labels.previousImage}
                  aria-disabled={i === 0 || undefined}
                  onClick={() => go(-1)}
                >
                  <ChevronLeft />
                </button>
                <span className="ca-viewer-count" aria-hidden="true">
                  {fill(labels.viewerCount, { i: i + 1, n })}
                </span>
                <button
                  type="button"
                  className="ca-icon-button"
                  aria-label={labels.nextImage}
                  aria-disabled={i === n - 1 || undefined}
                  onClick={() => go(1)}
                >
                  <ChevronRight />
                </button>
              </div>
            ) : (
              <span />
            )}
            <Dialog.Close className="ca-icon-button" data-ca="viewer-close" aria-label={labels.closeImage} ref={close}>
              <Close />
            </Dialog.Close>
          </div>
          <figure className="ca-viewer-stage" ref={setStageElement}>
            <img src={onBoard(image.url)} alt="" width={image.width} height={image.height} />
          </figure>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
