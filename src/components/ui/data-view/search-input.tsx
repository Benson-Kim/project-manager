"use client";

import { useEffect, useRef, useState } from "react";
import { useListUrlState } from "./use-list-url-state";
import { list as listMessages } from "@/lib/messages/common";

/**
 * A bar's search box: a row of its own on a phone; beside the filters from there up, where it
 * gives way first when the row is tight.
 */
export const searchWidthClass = "w-full min-w-0 sm:w-auto sm:min-w-28 sm:max-w-56 sm:flex-1";

/**
 * Controlled search input — debounces 250 ms, syncs to ?q= URL param.
 * Used inside module toolbars so all modules share the same behaviour.
 */
export function SearchInput({
  testId,
  placeholder,
  className,
}: {
  testId?: string;
  placeholder?: string;
  /** The box's own width classes, in place of the default ones. */
  className?: string;
}) {
  const { searchParams, update } = useListUrlState();
  const [query, setQuery] = useState(searchParams.get("q") ?? "");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Sync controlled value when URL param changes externally (e.g. clear-filters).
  // React-recommended setState-during-render pattern (avoids cascading renders).
  const [prevSearchParams, setPrevSearchParams] = useState(searchParams);
  if (prevSearchParams !== searchParams) {
    setPrevSearchParams(searchParams);
    setQuery(searchParams.get("q") ?? "");
  }

  useEffect(() => () => clearTimeout(debounceRef.current ?? undefined), []);

  const onChange = (value: string) => {
    setQuery(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => update({ q: value || null }), 250);
  };

  return (
    <label className={`${className ?? searchWidthClass} print:hidden`}>
      <span className="sr-only">{placeholder ?? listMessages.search}</span>
      <input
        type="search"
        autoComplete="off"
        placeholder={placeholder ?? listMessages.search}
        data-testid={testId ?? "search-input"}
        className={
          "min-h-control w-full rounded-md border border-line bg-surface px-2.5 text-sm text-ink"
        }
        value={query}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
