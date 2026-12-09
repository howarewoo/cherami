// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import { durationMs } from "./format";

/**
 * Moves list rows from their old places to their new ones when the rows change after a sort or
 * filter change, over --ca-motion-duration-list. Instant under prefers-reduced-motion. Animates
 * transform and opacity only. Returns a function to call when the visitor starts such a change.
 */
export function useFlip(list: RefObject<HTMLElement | null>, rows: readonly { id: number }[]) {
  const previous = useRef(new Map<number, { x: number; y: number }>());
  const pending = useRef(false);

  useLayoutEffect(() => {
    const element = list.current;
    const animate = pending.current;
    pending.current = false;
    if (!element) {
      previous.current = new Map();
      return;
    }
    const style = getComputedStyle(element);
    const duration = durationMs(style.getPropertyValue("--ca-motion-duration-list"));
    const easing = style.getPropertyValue("--ca-motion-ease").trim() || "ease-out";
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const base = element.getBoundingClientRect();
    const next = new Map<number, { x: number; y: number }>();
    for (const { id } of rows) {
      const item = element.querySelector<HTMLElement>(`[data-post-id="${id}"]`);
      if (!item) continue;
      const rect = item.getBoundingClientRect();
      const position = { x: rect.left - base.left, y: rect.top - base.top };
      next.set(id, position);
      if (!animate || reduce || duration <= 0 || typeof item.animate !== "function") continue;
      const old = previous.current.get(id);
      if (!old) {
        item.animate([{ opacity: 0 }, { opacity: 1 }], { duration, easing });
      } else if (old.x !== position.x || old.y !== position.y) {
        item.animate(
          [{ transform: `translate(${old.x - position.x}px, ${old.y - position.y}px)` }, { transform: "none" }],
          { duration, easing },
        );
      }
    }
    previous.current = next;
  }, [list, rows]);

  return useCallback(() => {
    pending.current = true;
  }, []);
}
