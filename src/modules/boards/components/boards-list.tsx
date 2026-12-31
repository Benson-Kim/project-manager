"use client";
import { BOARD_SORT, defaultBoardColumns } from "../schemas/board-rules";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import Link from "next/link";
import { useState } from "react";
import { DataView } from "@/components/ui/data-view/data-view";
import { SearchInput } from "@/components/ui/data-view/search-input";
import { ProjectFilter } from "@/components/ui/data-view/project-filter";
import { PageHeader } from "@/components/ui/page-header";
import { Toolbar } from "@/components/ui/toolbar";
import { Button } from "@/components/ui/button";
import { boards as boardsMessages } from "@/lib/messages/boards";
import { listEmptyState } from "@/components/ui/states";
import { ProjectLink } from "@/components/ui/project-link";
import type { BoardListRow } from "../schemas/board";
import type { ProjectOption } from "@/modules/projects/project-options";
import { createBoardAction } from "../actions";
import { BoardForm, BoardField } from "./board-form";
import { Input, Textarea } from "@/components/ui/form/inputs";
import { useAskingRouter } from "@/components/ui/form/use-asking-router";
import { ProjectCombobox } from "@/modules/projects/components/project-combobox";
import { boardFormSchema } from "../schemas/board-form";
import { createBoardInput } from "../schemas/board";
import { BOARD_NAME_MAX, BOARD_DESCRIPTION_MAX } from "../schemas/board-rules";
const M = boardsMessages;
export function BoardsList({
  rows,
  page,
  projects,
  projectId = null,
  scoped = false,
  allowCreate = true,
}: {
  rows: BoardListRow[];
  page: number;
  projects: ProjectOption[];
  projectId?: number | null;
  scoped?: boolean;
  allowCreate?: boolean;
}) {
  const router = useAskingRouter();
  const { searchParams } = useListUrlState();
  const filtersActive = Boolean(searchParams.get("q") || (!scoped && searchParams.get("project")));
  const [creating, setCreating] = useState(false);
  const boardHref = (id: number) =>
    scoped ? `/projects/${projectId}/boards/${id}` : `/boards/${id}`;
  const add = allowCreate ? (
    <Button variant="secondary" onClick={() => setCreating(true)}>
      {M.newBoard}
    </Button>
  ) : undefined;
  return (
    <>
      {/* The app bar titles /boards; a project's page has its own title row. */}
      {scoped ? (
        <PageHeader title={M.title} action={add} />
      ) : (
        <h1 className="sr-only">{M.title}</h1>
      )}
      <DataView
        moduleKey="boards"
        rows={rows}
        totalCount={rows[0]?.TotalCount ?? 0}
        page={page}
        initialView="grid"
        getRowId={(r) => r.BoardId}
        getRowLabel={(r) => r.Name}
        onOpen={(r) => router.push(boardHref(r.BoardId))}
        renderCard={(r) => (
          <div>
            <Link
              className="inline-flex min-h-mini items-center text-base font-medium text-accent"
              href={boardHref(r.BoardId)}
            >
              {r.Name}
            </Link>
            <p className="text-sm text-ink-muted">
              <ProjectLink projectId={r.ProjectId} className="text-accent">
                {r.ProjectName ?? M.noProject}
              </ProjectLink>
            </p>
            <p className="mt-2 line-clamp-3">{r.Description}</p>
          </div>
        )}
        columns={[
          {
            key: "Name",
            header: M.name,
            priority: 1,
            clamp: true,
            render: (r) => (
              <Link className="text-accent" href={boardHref(r.BoardId)}>
                {r.Name}
              </Link>
            ),
          },
          {
            key: "ProjectName",
            header: M.project,
            priority: 2,
            clamp: true,
            render: (r) => (
              <ProjectLink projectId={r.ProjectId}>{r.ProjectName ?? M.noProject}</ProjectLink>
            ),
          },
        ]}
        sort={BOARD_SORT}
        filtersActive={filtersActive}
        renderToolbar={(toggle) => (
          <Toolbar>
            <SearchInput />
            {!scoped ? <ProjectFilter options={projects} /> : null}
            {scoped ? null : add}
            {toggle}
          </Toolbar>
        )}
        empty={listEmptyState(filtersActive, M.ui.empty, add)}
      />
      {creating ? (
        <BoardForm
          title={M.newBoard}
          close={() => setCreating(false)}
          schema={boardFormSchema(createBoardInput, { columns: defaultBoardColumns() })}
          save={createBoardAction}
          onSaved={(created) => router.push(boardHref(created.BoardId))}
        >
          <BoardField name="name" label={M.name}>
            <Input name="name" required maxLength={BOARD_NAME_MAX} autoFocus />
          </BoardField>
          <BoardField name="description" label={M.description}>
            <Textarea name="description" maxLength={BOARD_DESCRIPTION_MAX} />
          </BoardField>
          <BoardField name="projectId" label={M.project}>
            <ProjectCombobox
              name="projectId"
              projects={projects}
              defaultValue={String(projectId ?? "")}
              emptyLabel={M.noProject}
            />
          </BoardField>
        </BoardForm>
      ) : null}
    </>
  );
}
