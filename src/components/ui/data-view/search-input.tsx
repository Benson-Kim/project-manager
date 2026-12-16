"use client";

import { useEffect, useRef, useState } from "react";
import { useListUrlState } from "./use-list-url-state";
import { list as listMessages } from "@/lib/messages/common";

/**
 * Controlled search input — debounces 250 ms, syncs to ?q= URL param.
 * Used inside module toolbars so all modules share the same behaviour.
 */
export function SearchInput({
  testId,
  placeholder,
  compact = false,
  className,
}: {
  testId?: string;
  placeholder?: string;
  /** The box's own width classes, in place of the default ones (a row that shares its width). */
  className?: string;
  /** A small, fixed-width box in a 32 px tools row (boards) instead of the full-width one. */
  compact?: boolean;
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
    <label
      className={`${className ?? (compact ? "w-full min-w-0 sm:w-56" : "min-w-0 flex-1")} print:hidden`}
    >
      <span className="sr-only">{placeholder ?? listMessages.search}</span>
      <input
        type="search"
        autoComplete="off"
        placeholder={placeholder ?? listMessages.search}
        data-testid={testId ?? "search-input"}
        className={`${compact ? "min-h-8" : "min-h-10"} w-full rounded-md border border-line bg-surface px-3 text-sm text-ink`}
        value={query}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
