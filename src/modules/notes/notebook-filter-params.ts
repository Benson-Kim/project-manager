import type { NotebookRow } from "./schemas/notebook";

/**
 * The shelf filter of a notes list (ADR-0084), read from the URL: every notebook, the ungrouped
 * notes (`none`), or one shelf the actor can already see. A shelf that is not among the ones
 * given — stale link, another project's — falls back to every notebook, so the filter can never
 * widen what the list proc returns.
 */
export interface NotebookFilterState {
  notebookId: number | null;
  withoutNotebook: boolean;
  active: boolean;
}

export function parseNotebookFilter(
  raw: string | string[] | undefined,
  notebooks: readonly NotebookRow[],
): NotebookFilterState {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === "none") return { notebookId: null, withoutNotebook: true, active: true };
  const id = Number(value);
  const found = Number.isInteger(id) && notebooks.some((n) => n.NotebookId === id);
  return found
    ? { notebookId: id, withoutNotebook: false, active: true }
    : { notebookId: null, withoutNotebook: false, active: false };
}
