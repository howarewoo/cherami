// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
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

/** Fills {placeholders} in a label. */
export const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));

/**
 * Fills {name} in a label with a display name, keeping one full stop when the name ends in one and
 * the label puts one straight after it ("Maya R." in "Signed in as {name}." isn't "Maya R..").
 */
export const fillName = (template: string, name: string) =>
  fill(name.endsWith(".") ? template.replace("{name}.", "{name}") : template, { name });

/** "40 seconds", "1 minute", "9 minutes" in the page's language: how long until a limit lifts. */
export function waitText(seconds: number) {
  const unit = seconds < 60 ? "second" : seconds < 3600 ? "minute" : "hour";
  const value = unit === "second" ? seconds : Math.ceil(seconds / (unit === "minute" ? 60 : 3600));
  return new Intl.NumberFormat(document.documentElement.lang || undefined, {
    style: "unit",
    unit,
    unitDisplay: "long",
  }).format(value);
}

/** Length in characters as the server counts them (code points). */
export const charCount = (text: string) => [...text].length;
