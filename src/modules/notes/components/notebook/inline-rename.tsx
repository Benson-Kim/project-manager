"use client";

import { useState } from "react";
import type { Followed } from "@/lib/edit-row-version";

/**
 * Renaming something where it stands — a shelf, a note, a tab. Enter keeps the new name, Escape
 * leaves it as it was, and clicking away keeps what was typed, the way a label behaves once you
 * have written on it.
 */
export function InlineRename({
  value,
  rowVer,
  label,
  testId,
  className,
  onDone,
}: {
  value: string;
  /** The version `value` is stored under. */
  rowVer: number;
  label: string;
  testId?: string;
  className?: string;
  /** `opened` is the name and version the typing started from. */
  onDone: (title: string | null, opened: Followed<number, string>) => void;
}) {
  const [opened] = useState({ value, rowVer });
  const [draft, setDraft] = useState(value);
  const done = () => onDone(draft === opened.value ? null : draft.trim() || null, opened);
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
          done();
        }
        if (event.key === "Escape") {
          event.preventDefault();
          onDone(null, opened);
        }
      }}
      onBlur={done}
      className={`rounded-lg border border-brand-400 bg-white px-2 py-1 text-xs text-slate-800 focus:outline-none dark:bg-slate-800 dark:text-slate-100 ${className ?? "w-full"}`}
    />
  );
}
