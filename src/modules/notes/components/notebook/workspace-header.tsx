"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { BinIcon } from "@/components/ui/action-icons";
import { RowActions } from "@/components/ui/row-actions";
import { rowActions } from "@/lib/messages/common";
import { notes as notesMessages } from "@/lib/messages/notes";
import { noteHref, notesListHref } from "../../note-links";
import type { Followed } from "@/lib/edit-row-version";
import { InlineRename } from "./inline-rename";
import { useDismiss } from "./use-dismiss";
import type { NoteRow } from "../../schemas/note";
import type { NotebookNote, NotebookWithNotes } from "../../schemas/notebook";

const M = notesMessages;

/**
 * The quiet top strip (ADR-0084): which notebook and note are open, with a switcher that searches
 * every shelf, the note's title where it can be renamed in place, whether the page is saved, and
 * the way to the reviews drawer and the document info. Light or dark is set in the app header.
 */
export function WorkspaceHeader({
  notebooks,
  ungrouped,
  notebook,
  note,
  noteTitle,
  dirty,
  saving,
  openComments,
  canCreate,
  canUpdate,
  canDelete,
  nameNotebookId,
  onNoteTitle,
  onSave,
  onToggleDrawer,
  onNewNotebook,
  onNewNoteIn,
  onRenameNotebook,
  onRenameNote,
  onDeleteNotebook,
  onDeleteNote,
  onNamedNotebook,
  onPrint,
}: {
  notebooks: NotebookWithNotes[];
  /** The notes on no shelf, shown as one group so every note is reachable here. */
  ungrouped: NotebookNote[];
  notebook: NotebookWithNotes | null;
  note: NoteRow;
  noteTitle: string;
  dirty: boolean;
  saving: boolean;
  openComments: number;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  /** A notebook just made, whose name box opens with the switcher so it can be typed at once. */
  nameNotebookId: number | null;
  onNoteTitle: (value: string) => void;
  onSave: () => void;
  onToggleDrawer: (tab: "reviews" | "metadata") => void;
  onNewNotebook: () => void;
  onNewNoteIn: (notebookId: number | null) => void;
  onRenameNotebook: (
    shelf: NotebookWithNotes,
    title: string,
    opened: Followed<number, string>,
  ) => void;
  onRenameNote: (item: NotebookNote, title: string, opened: Followed<number, string>) => void;
  onDeleteNotebook: (shelf: NotebookWithNotes) => void;
  onDeleteNote: () => void;
  onNamedNotebook: () => void;
  onPrint: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [renaming, setRenaming] = useState<{ kind: "shelf" | "note"; id: number } | null>(null);

  // A notebook just made is waiting for its name, so the switcher shows itself with that name box
  // already open. It is read straight off the prop rather than copied into state, so there is one
  // answer to "what is being renamed", and naming it is what puts the prop away.
  const showing = open || nameNotebookId !== null;
  const renamingNow =
    renaming ?? (nameNotebookId === null ? null : { kind: "shelf" as const, id: nameNotebookId });

  const endRename = () => {
    setRenaming(null);
    onNamedNotebook();
  };

  const close = useCallback(() => {
    setOpen(false);
    setSearch("");
    setRenaming(null);
    onNamedNotebook();
  }, [onNamedNotebook]);
  useDismiss(showing, close);

  const query = search.trim().toLowerCase();
  const matches = (item: NotebookNote) =>
    !query || (item.Title ?? "").toLowerCase().includes(query);
  const shelves = notebooks
    .map((shelf) => ({ shelf, notes: shelf.notes.filter(matches) }))
    .filter((entry) => !query || entry.notes.length > 0);
  const loose = ungrouped.filter(matches);

  /** One note in the tree, renamed in place on a double-click. */
  const noteRow = (item: NotebookNote) => {
    const isRenaming = renamingNow?.kind === "note" && renamingNow.id === item.NoteId;
    if (isRenaming) {
      return (
        <InlineRename
          key={item.NoteId}
          value={item.Title ?? ""}
          rowVer={item.RowVer}
          label={M.notebookTitle}
          testId="switcher-rename"
          onDone={(title, opened) => {
            endRename();
            if (title && title !== item.Title) onRenameNote(item, title, opened);
          }}
        />
      );
    }
    return (
      <div key={item.NoteId} className="flex items-center gap-1 pl-6">
        <Link
          href={noteHref({ NoteId: item.NoteId, ProjectId: note.ProjectId })}
          onDoubleClick={(event) => {
            if (!canUpdate) return;
            event.preventDefault();
            setRenaming({ kind: "note", id: item.NoteId });
          }}
          onKeyDown={(event) => {
            if (canUpdate && event.key === "F2") {
              event.preventDefault();
              setRenaming({ kind: "note", id: item.NoteId });
            }
          }}
          data-testid="switcher-note"
          className={`flex flex-1 items-center justify-between gap-1.5 truncate rounded-lg py-1.5 pr-2 text-xs transition-colors ${
            item.NoteId === note.NoteId
              ? "bg-white font-medium text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.06)] dark:bg-slate-800/90 dark:text-white"
              : "text-slate-600 hover:bg-slate-200/50 dark:text-slate-400 dark:hover:bg-slate-800/50"
          }`}
        >
          <span className="flex-1 truncate">{item.Title ?? M.untitled}</span>
        </Link>
        {canUpdate ? (
          <button
            type="button"
            onClick={() => setRenaming({ kind: "note", id: item.NoteId })}
            title={M.renameLabel}
            aria-label={M.renameLabel}
            className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1 text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            ✎
          </button>
        ) : null}
      </div>
    );
  };

  const status = saving ? M.saving : dirty ? M.unsaved : M.saved;
  const dotClass = saving ? "bg-amber-400" : dirty ? "bg-amber-500/80" : "bg-emerald-500/80";

  return (
    <header className="nb-no-print z-30 flex min-h-shell shrink-0 items-center justify-between gap-3 border-b max-sm:flex-wrap max-sm:gap-y-0 border-slate-200/60 bg-white/95 px-pad backdrop-blur-md dark:border-slate-800/70 dark:bg-[#0F1420]/95">
      <div className="flex min-w-0 items-center gap-2 max-sm:w-full">
        <Link
          href={notesListHref(note.ProjectId)}
          data-testid="notes-back"
          title={M.backToList}
          aria-label={M.backToList}
          className="shrink-0 rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
        >
          <svg
            className="h-4 w-4"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </Link>

        <div className="relative shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (showing) close();
              else setOpen(true);
            }}
            aria-label={`${M.notebook}: ${notebook?.Title ?? M.ungrouped}`}
            aria-expanded={showing}
            title={M.switchNotebooks}
            className="inline-flex min-h-mini items-center gap-1.5 rounded-lg bg-slate-100/80 px-2.5 py-1 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-200/70 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:bg-slate-700"
          >
            <svg
              className="h-3.5 w-3.5 shrink-0 text-brand-600 dark:text-brand-400"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
              <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
            </svg>
            <span className="max-w-[140px] truncate">{notebook?.Title ?? M.ungrouped}</span>
            <svg
              className="h-3 w-3 text-slate-400"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>

          {showing ? (
            <div
              onClick={(e) => e.stopPropagation()}
              className="nb-glass nb-pop absolute top-9 left-0 z-50 w-72 max-w-[calc(100vw-2rem)] space-y-2.5 rounded-2xl p-3 text-xs"
            >
              <div className="px-1">
                <span className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  {M.notebooksAndNotes}
                </span>
              </div>
              <div className="relative">
                <svg
                  className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={M.findNote}
                  aria-label={M.findNote}
                  className="w-full rounded-lg border border-slate-200/70 bg-slate-100/80 py-1.5 pr-2.5 pl-8 text-xs text-slate-700 placeholder:text-slate-400 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200"
                />
              </div>
              <div className="max-h-64 space-y-1.5 overflow-y-auto pr-0.5">
                {shelves.map(({ shelf, notes }) => {
                  const expanded = query ? true : !collapsed.has(shelf.NotebookId);
                  const isRenaming =
                    renamingNow?.kind === "shelf" && renamingNow.id === shelf.NotebookId;
                  return (
                    <div key={shelf.NotebookId} className="space-y-0.5">
                      {isRenaming ? (
                        <InlineRename
                          value={shelf.Title}
                          rowVer={shelf.RowVer}
                          label={M.notebookTitle}
                          testId="switcher-rename"
                          onDone={(title, opened) => {
                            endRename();
                            if (title && title !== shelf.Title) {
                              onRenameNotebook(shelf, title, opened);
                            }
                          }}
                        />
                      ) : (
                        <div
                          onDoubleClick={() =>
                            canUpdate && setRenaming({ kind: "shelf", id: shelf.NotebookId })
                          }
                          data-testid="switcher-notebook"
                          className="flex items-center justify-between gap-1 rounded-lg px-2 py-0.5 text-[11px] font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                        >
                          <button
                            type="button"
                            aria-expanded={expanded}
                            onClick={() =>
                              setCollapsed((set) => {
                                const next = new Set(set);
                                if (next.has(shelf.NotebookId)) next.delete(shelf.NotebookId);
                                else next.add(shelf.NotebookId);
                                return next;
                              })
                            }
                            onKeyDown={(event) => {
                              if (canUpdate && event.key === "F2") {
                                event.preventDefault();
                                setRenaming({ kind: "shelf", id: shelf.NotebookId });
                              }
                            }}
                            className="flex min-h-6 min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                          >
                            <svg
                              className={`h-3 w-3 shrink-0 opacity-60 transition-transform ${expanded ? "rotate-90" : ""}`}
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2.5"
                              aria-hidden="true"
                            >
                              <polyline points="9 18 15 12 9 6" />
                            </svg>
                            <span className="truncate">{shelf.Title}</span>
                          </button>
                          <div className="flex shrink-0 items-center gap-1">
                            {canUpdate ? (
                              <button
                                type="button"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setRenaming({ kind: "shelf", id: shelf.NotebookId });
                                }}
                                title={M.renameNotebook}
                                aria-label={M.renameNotebook}
                                data-testid="switcher-rename-notebook"
                                className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1 text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                              >
                                ✎
                              </button>
                            ) : null}
                            {canCreate ? (
                              <button
                                type="button"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  onNewNoteIn(shelf.NotebookId);
                                }}
                                title={M.newNoteInNotebook}
                                aria-label={M.newNoteInNotebook}
                                data-testid="switcher-new-note"
                                className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1 font-bold text-slate-500 dark:text-slate-400 hover:text-brand-600"
                              >
                                +
                              </button>
                            ) : null}
                            {canDelete ? (
                              <button
                                type="button"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  onDeleteNotebook(shelf);
                                }}
                                title={M.deleteNotebook}
                                aria-label={M.deleteNotebook}
                                data-testid="switcher-delete-notebook"
                                className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1 text-slate-500 dark:text-slate-400 hover:text-rose-500"
                              >
                                ×
                              </button>
                            ) : null}
                          </div>
                        </div>
                      )}
                      {expanded ? notes.map(noteRow) : null}
                    </div>
                  );
                })}

                {loose.length > 0 ? (
                  <div className="space-y-0.5">
                    <div className="flex items-center justify-between gap-1 px-2 py-1 text-[11px] font-semibold text-slate-400">
                      <span className="truncate">{M.ungrouped}</span>
                      {canCreate ? (
                        <button
                          type="button"
                          onClick={() => onNewNoteIn(null)}
                          title={M.newNoteInNotebook}
                          aria-label={M.newNoteInNotebook}
                          className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1 font-bold text-slate-500 dark:text-slate-400 hover:text-brand-600"
                        >
                          +
                        </button>
                      ) : null}
                    </div>
                    {loose.map(noteRow)}
                  </div>
                ) : null}
              </div>

              {canCreate ? (
                <button
                  type="button"
                  onClick={onNewNotebook}
                  data-testid="switcher-new-notebook"
                  className="flex min-h-mini w-full items-center gap-1.5 rounded-lg border-t border-slate-200/70 px-2 pt-2.5 pb-1 text-[11px] font-semibold text-brand-600 hover:underline dark:border-slate-700/70 dark:text-brand-400"
                >
                  <svg
                    className="h-3.5 w-3.5 shrink-0"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    aria-hidden="true"
                  >
                    <line x1="12" y1="5" x2="12" y2="19" />
                    <line x1="5" y1="12" x2="19" y2="12" />
                  </svg>
                  {M.newNotebook}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        <span className="text-xs text-slate-300 dark:text-slate-700">/</span>
        <input
          type="text"
          value={noteTitle}
          onChange={(e) => onNoteTitle(e.target.value)}
          readOnly={!canUpdate}
          placeholder={M.untitled}
          aria-label={M.notebookTitle}
          data-testid="note-title"
          className="nb-plain-focus -ml-1 w-40 min-w-0 truncate max-sm:grow rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-xs font-semibold text-slate-800 transition-colors placeholder:font-normal placeholder:text-slate-300 hover:border-slate-200 focus:border-brand-500 focus:outline-none sm:w-64 sm:text-[13px] dark:text-slate-100 dark:placeholder:text-slate-700 dark:hover:border-slate-800"
        />
      </div>

      <div className="flex shrink-9999 items-center gap-1 max-sm:ml-auto [&>:not([data-row-actions])]:shrink-0">
        {dirty && !saving && canUpdate ? (
          <button
            type="button"
            onClick={onSave}
            data-testid="note-save-state"
            title={M.saveUnsaved}
            className="mr-1.5 inline-flex items-center gap-1.5 rounded-lg bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-800 tabular-nums transition-colors hover:bg-amber-100 dark:bg-amber-500/15 dark:text-amber-200 dark:hover:bg-amber-500/25"
          >
            <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} />
            {status}
          </button>
        ) : (
          <span
            data-testid="note-save-state"
            className="mr-1.5 hidden items-center gap-1.5 text-[11px] tabular-nums text-slate-500 md:inline-flex dark:text-slate-400"
          >
            <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} />
            {status}
          </span>
        )}

        {canUpdate ? (
          <button
            type="button"
            onClick={onSave}
            data-testid="note-save"
            className="min-h-mini rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {M.saveSnapshot}
          </button>
        ) : null}

        <button
          type="button"
          onClick={() => onToggleDrawer("reviews")}
          aria-label={`${M.reviewsAndComments} (${openComments})`}
          title={M.reviewsAndComments}
          data-testid="note-reviews"
          className="inline-flex min-h-mini items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <svg
            className="h-3.5 w-3.5 text-slate-400"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
          <span className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            {openComments}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onToggleDrawer("metadata")}
          aria-label={M.documentInfo}
          title={M.documentInfo}
          data-testid="note-info"
          className="inline-flex min-h-mini min-w-mini items-center justify-center rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
        >
          <svg
            className="h-4 w-4"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="16" x2="12" y2="12" />
            <line x1="12" y1="8" x2="12.01" y2="8" />
          </svg>
        </button>

        <RowActions
          look="plain"
          testId="note-actions"
          moreLabel={rowActions.more(noteTitle || M.untitled)}
          actions={[
            { id: "print", label: M.print, testId: "note-print-preview", run: onPrint },
            {
              id: "delete",
              label: M.deleteNote,
              icon: <BinIcon />,
              tone: "danger",
              testId: "note-delete",
              hidden: !canDelete,
              run: onDeleteNote,
            },
          ]}
        />
      </div>
    </header>
  );
}
