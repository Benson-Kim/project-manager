"use client";

import { Select } from "@/components/ui/form/inputs";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { notes as notesMessages } from "@/lib/messages/notes";
import type { NotebookRow } from "../schemas/notebook";

const M = notesMessages;

/**
 * The shelf filter of a notes list (ADR-0084): every notebook, the ungrouped notes, or one
 * shelf. Kept in the URL (`?notebook=<id>|none`); the page checks it against the same shelves
 * before it reaches the list proc.
 */
export function NotebookFilter({ options }: { options: readonly NotebookRow[] }) {
  const { searchParams, update } = useListUrlState();
  return (
    <label className="shrink-0">
      <span className="sr-only">{M.notebooksAndNotes}</span>
      <Select
        name="notebook"
        data-testid="filter-notebook"
        value={searchParams.get("notebook") ?? ""}
        onChange={(e) => update({ notebook: e.target.value || null, page: null })}
        className="w-auto max-w-40"
      >
        <option value="">{M.allNotebooks}</option>
        <option value="none">{M.ungrouped}</option>
        {options.map((option) => (
          <option key={option.NotebookId} value={option.NotebookId}>
            {option.Title}
          </option>
        ))}
      </Select>
    </label>
  );
}
