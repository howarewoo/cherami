import type { Labels } from "../config/types";

export function formatDate(iso: string, now = new Date()) {
  const date = new Date(iso);
  const sameYear = date.getFullYear() === now.getFullYear();
  return new Intl.DateTimeFormat(document.documentElement.lang || undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(date);
}

export const votesWord = (labels: Labels, count: number) => (count === 1 ? labels.votes.one : labels.votes.other);

/** Reads a CSS duration token ("200ms" or "0.2s") in milliseconds. */
export function durationMs(value: string) {
  const text = value.trim();
  const number = Number.parseFloat(text);
  if (!Number.isFinite(number)) return 0;
  return text.endsWith("ms") ? number : text.endsWith("s") ? number * 1000 : number;
}
