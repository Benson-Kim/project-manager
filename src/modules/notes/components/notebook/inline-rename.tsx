"use client";

import { useState } from "react";

/**
 * Renaming something where it stands — a shelf, a note, a tab. Enter keeps the new name, Escape
 * leaves it as it was, and clicking away keeps what was typed, the way a label behaves once you
 * have written on it.
 */
export function InlineRename({
  value,
  label,
  testId,
  className,
  onDone,
}: {
  value: string;
  label: string;
  testId?: string;
  className?: string;
  onDone: (title: string | null) => void;
}) {
  const [draft, setDraft] = useState(value);
  return (
    <input
      type="text"
      autoFocus
      value={draft}
      aria-label={label}
      data-testid={testId}
      onChange={(event) => setDraft(event.target.value)}
      onClick={(event) => event.stopPropagation()}
      onFocus={(event) => event.target.select()}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          onDone(draft.trim() || null);
        }
        if (event.key === "Escape") {
          event.preventDefault();
          onDone(null);
        }
      }}
      onBlur={() => onDone(draft.trim() || null)}
      className={`rounded-lg border border-brand-400 bg-white px-2 py-1 text-xs text-slate-800 focus:outline-none dark:bg-slate-800 dark:text-slate-100 ${className ?? "w-full"}`}
    />
  );
}
