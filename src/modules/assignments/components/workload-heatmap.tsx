"use client";

import { buttonClass } from "@/components/ui/button-styles";
import { Fragment, useState } from "react";
import { Sheet } from "@/components/ui/dialog";
import { ProjectLink } from "@/components/ui/project-link";
import { TONES } from "@/components/ui/tones";
import { formatDate } from "@/lib/format";
import type { OptionColor } from "@/lib/lookup-lists";
import {
  assignments as assignmentsMessages,
  capacity as capacityMessages,
} from "@/lib/messages/projects";
import {
  formatHours,
  totalHoursOf,
  type HeatmapProjectRow,
  type HeatmapRow,
  type WeekLoad,
  type WeekShare,
} from "../heatmap";
import type { WorkloadBand, WorkloadCell } from "../schemas/workload";

const C = capacityMessages;

/** Each band has a colour and always its word, so the colour is never the only signal. */
const BAND_TONE: Record<WorkloadBand, OptionColor> = {
  under: "blue",
  ok: "green",
  full: "yellow",
  over: "red",
  conflict: "purple",
};

/**
 * Person by week: what each person can give against what their work asks for. A row opens to
 * the projects behind the hours; work on projects the reader cannot open is one "Other
 * projects" row, with hours and a count and no names. Rebalance lists a person's hours by
 * project, each a way in to the project where the work can be handed on.
 */
export function WorkloadHeatmap({
  weeks,
  rows,
  currentProjectId = null,
  testId = "workload-heatmap",
}: {
  weeks: readonly string[];
  rows: readonly HeatmapRow[];
  /** Set on a project's own page, where the figures are read against that project. */
  currentProjectId?: number | null;
  testId?: string;
}) {
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const [rebalancing, setRebalancing] = useState<HeatmapRow | null>(null);

  if (rows.length === 0)
    return (
      <p className="text-sm text-ink-muted" data-testid={`${testId}-empty`}>
        {C.empty}
      </p>
    );

  const toggle = (personId: number) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(personId)) next.delete(personId);
      else next.add(personId);
      return next;
    });

  return (
    <>
      <div
        className="relative overflow-x-auto rounded-md border border-line"
        tabIndex={0}
        role="region"
        aria-label={C.heading}
      >
        <table className="min-w-full border-collapse text-sm" data-testid={testId}>
          <thead>
            <tr className="border-b border-line bg-surface-raised text-left">
              <th scope="col" className="px-3 py-2 font-medium">
                {C.person}
              </th>
              {weeks.map((week) => (
                <th key={week} scope="col" className="px-2 py-2 text-xs font-medium tabular-nums">
                  <span className="sr-only">{C.weekOf(formatDate(week))}</span>
                  <span aria-hidden="true">{formatDate(week)}</span>
                </th>
              ))}
              <th scope="col" className="px-2 py-2">
                <span className="sr-only">{C.rebalance}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const expanded = open.has(row.personId);
              return (
                <Fragment key={row.personId}>
                  <tr className="border-b border-line" data-testid="workload-person">
                    <th
                      scope="row"
                      className="max-w-56 px-3 py-1 text-left font-normal break-words"
                    >
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-label={
                          expanded
                            ? C.hideProjects(row.displayName)
                            : C.showProjects(row.displayName)
                        }
                        onClick={() => toggle(row.personId)}
                        className="inline-flex min-h-control items-center gap-1 text-left text-ink"
                      >
                        <span aria-hidden="true">{expanded ? "▾" : "▸"}</span>
                        <span>{row.displayName}</span>
                      </button>
                    </th>
                    {row.cells.map((cell, i) => (
                      <HeatCell
                        key={weeks[i]}
                        cell={cell}
                        share={row.shares[i] ?? null}
                        onProjectPage={currentProjectId !== null}
                      />
                    ))}
                    <td className="px-2 py-1 text-right">
                      <button
                        type="button"
                        data-testid="workload-rebalance"
                        aria-label={C.rebalanceFor(row.displayName)}
                        onClick={() => setRebalancing(row)}
                        className={buttonClass("secondary")}
                      >
                        {C.rebalance}
                      </button>
                    </td>
                  </tr>
                  {expanded
                    ? row.projects.map((project) => (
                        <ProjectRow
                          key={`${row.personId}:${project.key}`}
                          project={project}
                          weeks={weeks}
                          currentProjectId={currentProjectId}
                        />
                      ))
                    : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <Sheet
        open={rebalancing !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setRebalancing(null);
        }}
        title={rebalancing ? C.rebalanceFor(rebalancing.displayName) : ""}
        description={C.rebalanceIntro}
      >
        {rebalancing ? (
          <RebalanceList row={rebalancing} currentProjectId={currentProjectId} />
        ) : null}
      </Sheet>
    </>
  );
}

const hoursText = (hours: number | null) =>
  hours === null ? C.noEstimate : assignmentsMessages.hours(formatHours(hours));

const weekText = (project: HeatmapProjectRow, week: WeekLoad) =>
  project.kind === "hidden"
    ? C.inProjects(hoursText(week.hours), week.projects)
    : hoursText(week.hours);

/** What a cell says about projects beyond the one the reader has in mind, if anything. */
function shareText(share: WeekShare | null, onProjectPage: boolean) {
  if (!share) return null;
  if (!onProjectPage) return share.projects > 1 ? C.acrossProjects(share.projects) : null;
  if (share.otherProjects === 0) return null;
  const hours = share.otherHours ? formatHours(share.otherHours) : null;
  return C.includesOther(share.otherProjects, hours);
}

function ProjectName({
  project,
  currentProjectId,
  className,
}: {
  project: HeatmapProjectRow;
  currentProjectId: number | null;
  className: string;
}) {
  if (project.projectId === null)
    return (
      <span className="text-ink-muted">
        {project.kind === "hidden" ? C.otherProjects : C.otherWork}
      </span>
    );
  return (
    <>
      <ProjectLink projectId={project.projectId} className={className}>
        {project.projectName}
      </ProjectLink>
      {project.projectId === currentProjectId ? (
        <span className="text-ink-muted"> {C.thisProject}</span>
      ) : null}
    </>
  );
}

export function ProjectRow({
  project,
  weeks,
  currentProjectId,
}: {
  project: HeatmapProjectRow;
  weeks: readonly string[];
  currentProjectId: number | null;
}) {
  return (
    <tr className="border-b border-line bg-surface-sunken text-xs" data-testid="workload-project">
      <th scope="row" className="max-w-56 py-1 pr-3 pl-8 text-left font-normal break-words">
        <ProjectName
          project={project}
          currentProjectId={currentProjectId}
          className="text-accent"
        />
      </th>
      {project.weeks.map((week, i) => (
        <td key={weeks[i]} className="px-2 py-1 text-right tabular-nums">
          {week ? weekText(project, week) : ""}
        </td>
      ))}
      <td />
    </tr>
  );
}

function HeatCell({
  cell,
  share,
  onProjectPage,
}: {
  cell: WorkloadCell | null;
  share: WeekShare | null;
  onProjectPage: boolean;
}) {
  if (!cell) return <td className="px-2 py-1" />;
  const tone = TONES[BAND_TONE[cell.band]].fill;
  const projects = shareText(share, onProjectPage);
  return (
    <td className={`px-2 py-1 align-top ${tone}`} data-band={cell.band}>
      <span className="block text-xs font-semibold">{C.bands[cell.band]}</span>
      <span className="block text-xs tabular-nums">
        {C.load(formatHours(cell.demandHours), formatHours(cell.capacityHours))}
      </span>
      {projects ? <span className="block text-xs">{projects}</span> : null}
      {cell.actualHours > 0 ? (
        <span className="block text-xs tabular-nums">
          {C.logged(formatHours(cell.actualHours))}
        </span>
      ) : null}
      {cell.unestimatedCount > 0 ? (
        <span className="block text-xs">{C.unestimated(cell.unestimatedCount)}</span>
      ) : null}
    </td>
  );
}

export function RebalanceList({
  row,
  currentProjectId,
}: {
  row: HeatmapRow;
  currentProjectId: number | null;
}) {
  if (row.projects.length === 0) return <p className="text-sm text-ink-muted">{C.noProjects}</p>;
  return (
    <ul
      className="m-0 flex list-none flex-col divide-y divide-line p-0"
      data-testid="rebalance-list"
    >
      {row.projects.map((project) => {
        const total = totalHoursOf(project);
        return (
          <li
            key={project.key}
            className="flex min-h-control items-center justify-between gap-3 py-2 text-sm"
          >
            <span className="min-w-0 break-words">
              <ProjectName
                project={project}
                currentProjectId={currentProjectId}
                className="font-medium text-accent"
              />
            </span>
            <span className="shrink-0 tabular-nums text-ink-muted">
              {total === null ? C.noEstimate : C.totalHours(formatHours(total))}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
