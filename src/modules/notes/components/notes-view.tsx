"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { DataView } from "@/components/ui/data-view/data-view";
import { ProjectFilter } from "@/components/ui/data-view/project-filter";
import { SearchInput } from "@/components/ui/data-view/search-input";
import type { DataViewColumn } from "@/components/ui/data-view/types";
import { ProjectLink } from "@/components/ui/project-link";
import { listEmptyState } from "@/components/ui/states";
import { Toolbar } from "@/components/ui/toolbar";
import { useAskingRouter } from "@/components/ui/form/use-asking-router";
import { formatDate } from "@/lib/format";
import type { ListLayout } from "@/lib/list-layout";
import type { ViewMode } from "@/lib/list-params";
import { projectPicker as projectPickerMessages } from "@/lib/messages/common";
import { notes as notesMessages } from "@/lib/messages/notes";
import { noteHref } from "../note-links";
import type { NoteListRow } from "../schemas/note";
import { NOTE_SORT } from "../schemas/note";
import type { NotebookRow } from "../schemas/notebook";
import { NotebookFilter } from "./notebook-filter";

const M = notesMessages;

/**
 * Notes list: a read-only DataView of notebooks; the title opens the workspace.
 * On the cross-project page (/notes) it adds the Project column and filter.
 */
export function NotesView({
  rows,
  totalCount,
  page,
  initialView,
  layout,
  filtersActive,
  projectFilterOptions,
  notebookOptions,
  emptyBody = M.emptyBody,
  newItemAction,
  newInBar = false,
}: {
  rows: NoteListRow[];
  totalCount: number;
  page: number;
  initialView: ViewMode;
  layout?: ListLayout | null;
  filtersActive: boolean;
  /** The projects of the cross-project page's filter; omitted on a project page. */
  projectFilterOptions?: readonly { id: number; name: string }[];
  /** The shelves this list may be narrowed to (ADR-0084). */
  notebookOptions?: readonly NotebookRow[];
  emptyBody?: string;
  newItemAction?: React.ReactNode;
  /** Show New in the bar, on the page whose title row is the app bar. */
  newInBar?: boolean;
}) {
  const router = useAskingRouter();
  const label = (row: NoteListRow) => row.Title ?? M.untitled;

  const find = useSearchParams().get("q")?.trim() || undefined;

  const columns: DataViewColumn<NoteListRow>[] = [
    {
      key: "Title",
      header: M.notebookTitle,
      priority: 1,
      clamp: true,
      render: (r) => (
        <Link href={noteHref(r, find)} className="font-medium text-accent">
          {label(r)}
        </Link>
      ),
    },
    ...(projectFilterOptions
      ? [
          {
            key: "ProjectName",
            header: projectPickerMessages.header,
            priority: 2 as const,
            clamp: true,
            render: (r: NoteListRow) => (
              <ProjectLink projectId={r.ProjectId}>
                {r.ProjectName ?? projectPickerMessages.none}
              </ProjectLink>
            ),
          },
        ]
      : []),
    {
      key: "NotebookName",
      header: M.notebook,
      priority: 2,
      render: (r) => r.NotebookName ?? M.ungrouped,
    },
    { key: "TabCount", header: M.pageCount, priority: 2, render: (r) => r.TabCount },
    {
      key: "LastEditedAtUtc",
      header: M.lastEdited,
      priority: 2,
      render: (r) => <span className="whitespace-nowrap">{formatDate(r.LastEditedAtUtc)}</span>,
    },
  ];

  return (
    <DataView
      moduleKey="notes"
      rows={rows}
      totalCount={totalCount}
      page={page}
      initialView={initialView}
      initialLayout={layout}
      getRowId={(row) => row.NoteId}
      getRowLabel={label}
      filtersActive={filtersActive}
      onOpen={(row) => router.push(noteHref(row, find))}
      renderCard={(row) => (
        <div className="flex flex-col gap-1.5">
          <p className="line-clamp-2 text-sm font-semibold text-ink">{label(row)}</p>
          {projectFilterOptions ? (
            <p className="text-xs text-ink-muted">
              <ProjectLink projectId={row.ProjectId} className="text-accent">
                {row.ProjectName ?? projectPickerMessages.none}
              </ProjectLink>
            </p>
          ) : null}
          <p className="text-sm text-ink-muted">
            {`${row.NotebookName ?? M.ungrouped} · ${row.TabCount} ${M.pageCount.toLowerCase()} · ${formatDate(row.LastEditedAtUtc)}`}
          </p>
        </div>
      )}
      columns={columns}
      sort={NOTE_SORT}
      renderToolbar={(viewToggle) => (
        <Toolbar>
          <SearchInput testId="notes-search" />
          {projectFilterOptions ? <ProjectFilter options={projectFilterOptions} /> : null}
          {notebookOptions && notebookOptions.length > 0 ? (
            <NotebookFilter options={notebookOptions} />
          ) : null}
          {newInBar ? newItemAction : null}
          {viewToggle}
        </Toolbar>
      )}
      empty={listEmptyState(filtersActive, emptyBody, newItemAction)}
    />
  );
}
