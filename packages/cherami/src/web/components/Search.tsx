// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useConfig } from "../config-context";
import { SEARCH_MAX } from "../router";
import { Close, Search as SearchIcon } from "./icons";

/** How long typing pauses before the list updates. Enter searches at once. */
const DEBOUNCE_MS = 250;

/**
 * The board's search field. `query` is the search in the URL (`?q=`); `onSearch` gets each new
 * search, trimmed, after a pause in typing, on Enter, or "" when the field is cleared (× or Escape).
 */
export function SearchField({
  query,
  onSearch,
  inputRef,
}: {
  query: string;
  onSearch: (query: string) => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const { labels } = useConfig();
  const id = useId();
  const [text, setText] = useState(query);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The last search handed to the board, so a URL change from outside (Back, a status link, Clear
  // search) can be told apart from our own.
  const sent = useRef(query);

  useEffect(() => {
    if (query === sent.current) return;
    clearTimeout(timer.current);
    sent.current = query;
    setText(query);
  }, [query]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const send = (value: string) => {
    clearTimeout(timer.current);
    const next = value.trim();
    if (next === sent.current) return;
    sent.current = next;
    onSearch(next);
  };
  const change = (value: string) => {
    setText(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => send(value), DEBOUNCE_MS);
  };
  // Clearing keeps focus in the field, so the next search is a keystroke away.
  const clear = () => {
    flushSync(() => setText(""));
    send("");
    inputRef.current?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Escape" || text === "") return;
    event.preventDefault();
    clear();
  };

  return (
    <search data-ca="search">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          send(text);
          // Touch screens: hide the keyboard so the results show.
          if (matchMedia("(pointer: coarse)").matches) inputRef.current?.blur();
        }}
      >
        <label className="ca-visually-hidden" htmlFor={id}>
          {labels.searchLabel}
        </label>
        <span className="ca-search-icon">
          <SearchIcon />
        </span>
        <input
          id={id}
          ref={inputRef}
          type="search"
          data-ca="search-input"
          value={text}
          placeholder={labels.searchPlaceholder}
          maxLength={SEARCH_MAX}
          enterKeyHint="search"
          autoComplete="off"
          onChange={(event) => change(event.target.value)}
          onKeyDown={onKeyDown}
        />
        {text !== "" ? (
          <button type="button" data-ca="search-clear" aria-label={labels.clearSearch} onClick={clear}>
            <Close />
          </button>
        ) : null}
      </form>
    </search>
  );
}
