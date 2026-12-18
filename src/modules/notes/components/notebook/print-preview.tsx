"use client";

import Link from "next/link";
import { actions as actionsMessages } from "@/lib/messages/common";
import { notes as notesMessages } from "@/lib/messages/notes";
import { notePrintHref } from "../../note-links";
import type { NoteRow, NoteSectionRow, NoteTabRow } from "../../schemas/note";
import type { NotebookWithNotes } from "../../schemas/notebook";
import { parsePageLayout } from "../../schemas/page-layout";
import { formatPageNumber } from "../../notebook/page-model";
import type { PageBlockViews } from "./block-views";
import { PrintedBlocks } from "./printed-blocks";

/** The preview sheet's width inside its padding and border, in CSS pixels. */
const PREVIEW_COLUMN = 638;

const M = notesMessages;

/**
 * Print preview (ADR-0084): every page of the open tab as it will come out of the printer —
 * the page's own typeface and size, its pictures, its pairs, and the footer that carries the
 * notebook, the note and the page number in the style the tab is set to.
 */
export function PrintPreview({
  note,
  notebook,
  section,
  pages,
  views,
  onClose,
}: {
  note: NoteRow;
  notebook: NotebookWithNotes | null;
  section: NoteSectionRow | null;
  pages: NoteTabRow[];
  views: PageBlockViews;
  onClose: () => void;
}) {
  const footer = `${notebook ? `${notebook.Title} · ` : ""}${note.Title ?? M.untitled}`;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="nb-pop flex h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 shadow-2xl dark:border-slate-800 dark:bg-slate-950"
      >
        <div className="flex items-center justify-between border-b border-slate-200 bg-white px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div>
            <h3 className="text-heading font-semibold">{M.printPreview}</h3>
            <span className="text-[11px] text-slate-400">
              {footer} · {pages.length}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href={notePrintHref(note)}
              data-testid="note-print-link"
              className="rounded-lg px-3 py-1.5 text-xs text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {M.printNow}
            </Link>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-3 py-1.5 text-xs text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {actionsMessages.close}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-medium text-white dark:bg-brand-600"
            >
              {M.print}
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-6">
          {pages.length === 0 ? (
            <p className="text-center text-sm text-slate-500">{section ? M.emptyTab : M.noPages}</p>
          ) : null}
          {pages.map((page, index) => {
            const layout = parsePageLayout(page.LayoutJson, page.Content);
            const number = formatPageNumber(section?.PageNumberStyle ?? null, index, pages.length, {
              pageOf: M.pageOf,
            });
            return (
              <div
                key={page.NoteTabId}
                data-paper=""
                className={`mx-auto flex min-h-[500px] max-w-[720px] flex-col justify-between rounded-xl border border-slate-200 bg-white p-10 text-slate-900 shadow ${layout.fontFamily}`}
                style={{ fontSize: layout.fontSize }}
              >
                <div>
                  <div className="mb-5 flex items-baseline justify-between border-b border-slate-200 pb-3">
                    <h2 className="text-xl font-bold">{page.Title ?? M.untitledPage}</h2>
                    <span className="font-mono text-xs text-slate-400">{number}</span>
                  </div>
                  <PrintedBlocks
                    blocks={layout.blocks}
                    views={views[page.NoteTabId] ?? {}}
                    marks={layout.marks}
                    width={PREVIEW_COLUMN}
                  />
                </div>
                <div className="mt-8 flex justify-between border-t border-slate-200 pt-3 font-sans text-[11px] text-slate-400">
                  <span>{footer}</span>
                  <span>{number}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
