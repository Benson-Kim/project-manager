"use client";

import { useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { ProjectLink } from "@/components/ui/project-link";
import { listEmptyState } from "@/components/ui/states";
import { dateColumn, listColumn, textColumn } from "@/components/ui/data-view/columns";
import { DataView } from "@/components/ui/data-view/data-view";
import type { DataViewColumn } from "@/components/ui/data-view/types";

import { rowAllows } from "@/lib/auth/actor-access";
import { formatDate } from "@/lib/format";
import type { ListLayout } from "@/lib/list-layout";
import type { ViewMode } from "@/lib/list-params";
import { governance as governanceMessages } from "@/lib/messages/governance";
import {
  projectTemplates as projectTemplatesMessages,
  projects as projectsMessages,
} from "@/lib/messages/projects";
import { personColumn } from "@/modules/people/components/person-cell";
import { personCellSaver, pickedPeople } from "@/modules/people/schemas/person-ref";
import { ProjectHealthBadges } from "@/components/ui/project-health-badges";
import { useAskingRouter } from "@/components/ui/form/use-asking-router";
import type { PortfolioProjectRow } from "@/modules/governance/schemas/portfolio";

import { createProjectAction, updateProjectAction } from "../actions";
import type { ProjectListRow, ProjectRow } from "../schemas/project";
import { PROJECT_MANAGER, projectFormValues } from "../schemas/project-form";

import { ProjectsToolbar } from "./projects-toolbar";
import { PROJECT_SORT } from "../schemas/project";

function dateRange(row: ProjectListRow): string {
  const start = formatDate(row.StartDate);
  const end = formatDate(row.EndDate);
  if (start && end) return `${start} to ${end}`;
  return start || end || "";
}

function StatusBadge({ value }: { value: string | null }) {
  if (!value) return null;

  return (
    <span className="inline-flex items-center rounded-full border border-line bg-surface-sunken px-2.5 py-1 text-xs font-medium leading-none text-ink">
      {value}
    </span>
  );
}

function PriorityBadge({ value }: { value: string | null }) {
  if (!value) return null;

  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted">
      <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
      {value}
    </span>
  );
}

type Row = ProjectListRow;
const P = projectsMessages.placeholders;

/** The project manager's name in the list, or a dash when nobody is named. */
export function ManagerName({ row }: { row: ProjectRow }) {
  const name = PROJECT_MANAGER.label(row);
  return name ? (
    <span className="text-ink">{name}</span>
  ) : (
    <span className="text-ink-faint">—</span>
  );
}

/** Marks a project new ones can start from. */
function TemplateMarker({ row }: { row: ProjectRow }) {
  return row.IsTemplate ? <Badge value={projectTemplatesMessages.marker} tone="blue" /> : null;
}

/** The project manager on a project's card, when anybody is named. */
export function ManagerLine({ row }: { row: ProjectRow }) {
  const name = PROJECT_MANAGER.label(row);
  return name ? <p className="text-xs text-ink-muted">{name}</p> : null;
}

const dateCell = (value: Date | null) => (
  <span className="whitespace-nowrap tabular-nums text-ink-muted">{formatDate(value) || "—"}</span>
);

export const projectColumns: DataViewColumn<Row>[] = [
  textColumn({
    key: "ProjectName",
    header: projectsMessages.name,
    priority: 1,
    field: "projectName",
    value: (r) => r.ProjectName,
    placeholder: P.name,
    maxLength: 255,
    editable: () => false,
    clamp: true,
    render: (r) => (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <ProjectLink projectId={r.ProjectId} className="font-medium text-accent">
          {r.ProjectName}
        </ProjectLink>
        <TemplateMarker row={r} />
      </span>
    ),
  }),
  listColumn({
    key: "ProjectStatus",
    header: projectsMessages.status,
    priority: 1,
    field: "projectStatus",
    list: "project.status",
    value: (r) => r.ProjectStatus,
    placeholder: P.status,
    render: (r) => <StatusBadge value={r.ProjectStatus} />,
  }),
  listColumn({
    key: "ProjectPhase",
    header: projectsMessages.phase,
    priority: 2,
    field: "projectPhase",
    list: "project.phase",
    value: (r) => r.ProjectPhase,
    placeholder: P.phase,
    render: (r) =>
      r.ProjectPhase ? (
        <span className="text-ink">{r.ProjectPhase}</span>
      ) : (
        <span className="text-ink-faint">—</span>
      ),
  }),
  listColumn({
    key: "ProjectPriority",
    header: projectsMessages.priority,
    priority: 2,
    field: "projectPriority",
    list: "project.priority",
    value: (r) => r.ProjectPriority,
    placeholder: P.priority,
    render: (r) => <PriorityBadge value={r.ProjectPriority} />,
  }),
  personColumn(PROJECT_MANAGER, {
    key: "ProjectManager",
    header: projectsMessages.manager,
    priority: 2,
    placeholder: P.manager,
    maxLength: 255,
    render: (r) => <ManagerName row={r} />,
  }),
  dateColumn({
    key: "StartDate",
    header: projectsMessages.startDate,
    priority: 3,
    field: "startDate",
    value: (r) => r.StartDate,
    placeholder: P.startDate,
    render: (r) => dateCell(r.StartDate),
  }),
  dateColumn({
    key: "EndDate",
    header: projectsMessages.endDate,
    priority: 3,
    field: "endDate",
    value: (r) => r.EndDate,
    placeholder: P.endDate,
    render: (r) => dateCell(r.EndDate),
  }),
];

const H = governanceMessages.portfolio;

/** Each project's health colour, made by the page: it opens what is behind it. */
type HealthPills = Readonly<Record<number, React.ReactNode>>;
const NO_PILLS: HealthPills = {};

/** The read-only health column the toolbar toggle adds; it never takes a datasheet editor. */
function healthColumn(
  health: ReadonlyMap<number, PortfolioProjectRow>,
  pills: HealthPills,
): DataViewColumn<Row> {
  return {
    key: "PortfolioHealth",
    header: projectsMessages.healthAndBurn,
    priority: 1,
    render: (r) => <ProjectHealthBadges row={health.get(r.ProjectId)} pill={pills[r.ProjectId]} />,
  };
}

function HealthToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      data-testid="toggle-project-health"
      onClick={onToggle}
      className="min-h-control shrink-0 rounded-md border border-line px-3 text-sm text-ink aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent-strong"
    >
      {on ? H.hideHealth : H.showHealth}
    </button>
  );
}

/** Datasheet edits go through the same update action as the charter. */
export const saveProjectCell = personCellSaver<Row, ProjectRow>(
  projectFormValues,
  updateProjectAction,
  { rowId: (row) => row.ProjectId, cells: [PROJECT_MANAGER] },
);
const canEditRow = rowAllows("projects:update");

/**
 * Projects list: each row opens the project workspace. List view is a
 * datasheet: Managers edit their projects' cells in place, and any
 * user adds a project from the new-entry row (they become its Manager).
 */
export function ProjectsView({
  rows,
  totalCount,
  page,
  initialView,
  layout,
  filtersActive,
  canCreate,
  newProjectAction,
  fromTemplateAction,
  portfolioHealth,
  healthPills = NO_PILLS,
}: {
  rows: ProjectListRow[];
  /** Shown in the toolbar to people who may create a project. */
  fromTemplateAction?: React.ReactNode;
  /** Health per readable project; null or omitted hides the toggle (the summary did not load). */
  portfolioHealth?: readonly PortfolioProjectRow[] | null;
  healthPills?: HealthPills;
  /** Shows the datasheet's new-entry row. */
  canCreate: boolean;
  totalCount: number;
  page: number;
  initialView: ViewMode;
  /** The user's saved datasheet layout (DataView initialLayout). */
  layout?: ListLayout | null;
  filtersActive: boolean;
  newProjectAction?: React.ReactNode;
}) {
  const router = useAskingRouter();
  const [showHealth, setShowHealth] = useState(false);
  const health = useMemo(
    () => new Map((portfolioHealth ?? []).map((row) => [row.ProjectId, row])),
    [portfolioHealth],
  );
  const healthOn = showHealth && Boolean(portfolioHealth);
  const shownColumns = useMemo(
    () =>
      healthOn
        ? [projectColumns[0]!, healthColumn(health, healthPills), ...projectColumns.slice(1)]
        : projectColumns,
    [healthOn, health, healthPills],
  );

  return (
    <DataView
      moduleKey="projects"
      rows={rows}
      totalCount={totalCount}
      page={page}
      initialView={initialView}
      initialLayout={layout}
      getRowId={(row) => row.ProjectId}
      getRowLabel={(row) => row.ProjectName}
      onOpen={(row) => router.push(`/projects/${row.ProjectId}`)}
      renderCard={(row) => (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold text-ink">{row.ProjectName}</p>
          <div className="flex flex-wrap gap-1.5">
            <TemplateMarker row={row} />
            <Badge value={row.ProjectStatus} />
            <Badge value={row.ProjectPhase} />
            <Badge value={row.ProjectPriority} />
          </div>
          <ManagerLine row={row} />
          {dateRange(row) ? <p className="text-xs text-ink-muted">{dateRange(row)}</p> : null}
          {healthOn ? (
            <ProjectHealthBadges
              row={health.get(row.ProjectId)}
              pill={healthPills[row.ProjectId]}
            />
          ) : null}
        </div>
      )}
      columns={shownColumns}
      sort={PROJECT_SORT}
      datasheet={{
        canEditRow,
        saveCell: saveProjectCell,
        addRow: canCreate
          ? { add: (values) => createProjectAction(pickedPeople(values, PROJECT_MANAGER)) }
          : undefined,
      }}
      renderToolbar={(viewToggle) => (
        <ProjectsToolbar>
          {fromTemplateAction}
          {portfolioHealth ? (
            <HealthToggle on={showHealth} onToggle={() => setShowHealth((on) => !on)} />
          ) : null}
          {viewToggle}
        </ProjectsToolbar>
      )}
      empty={listEmptyState(filtersActive, projectsMessages.emptyBody, newProjectAction)}
    />
  );
}
