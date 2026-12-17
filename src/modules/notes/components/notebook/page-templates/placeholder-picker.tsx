"use client";

import { PLACEHOLDER_CHIP } from "@/components/ui/rich-text/placeholder-chip";
import { pageTemplates as pageTemplatesMessages } from "@/lib/messages/notes";
import { placeholderToken } from "@/lib/rich-text/placeholders";
import { PAGE_PLACEHOLDERS } from "../../../notebook/placeholders";

const M = pageTemplatesMessages;

/**
 * The placeholders a template may hold, one button each. A button puts its token where the person
 * was last typing, in the page title or in the page text; `onInsert` decides which.
 */
export function PlaceholderPicker({ onInsert }: { onInsert: (token: string) => void }) {
  return (
    <div role="group" aria-label={M.placeholders} className="space-y-1.5">
      <p className="text-sm text-ink">{M.placeholders}</p>
      <div className="flex flex-wrap gap-1.5">
        {PAGE_PLACEHOLDERS.map(({ name, label }) => (
          <button
            key={name}
            type="button"
            // Keeps the caret where it was in the box being written in.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onInsert(placeholderToken(name))}
            aria-label={M.insertPlaceholder(label)}
            title={placeholderToken(name)}
            data-testid={`placeholder-${name}`}
            className="inline-flex min-h-control items-center gap-1.5 rounded-md border border-line bg-surface px-2 text-xs text-ink transition-colors hover:bg-hover"
          >
            <span className={PLACEHOLDER_CHIP}>{placeholderToken(name)}</span>
            <span>{label}</span>
          </button>
        ))}
      </div>
      <p className="text-xs text-ink-muted">{M.placeholdersHint}</p>
    </div>
  );
}
