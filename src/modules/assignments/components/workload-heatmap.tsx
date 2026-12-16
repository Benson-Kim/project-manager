"use client";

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
import { formatHours, type HeatmapRow } from "../heatmap";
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
 * commitments" row, hours only. Rebalance lists a person's hours by project, each a way in to
 * the project where the work can be handed on.
 */
export function WorkloadHeatmap({
  weeks,
  rows,
  testId = "workload-heatmap",
}: {
  weeks: readonly string[];
  rows: readonly HeatmapRow[];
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
                    <th scope="row" className="px-3 py-1 text-left font-normal">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-label={
                          expanded
                            ? C.hideProjects(row.displayName)
                            : C.showProjects(row.displayName)
                        }
                        onClick={() => toggle(row.personId)}
                        className="inline-flex min-h-11 items-center gap-1 text-left text-ink"
                      >
                        <span aria-hidden="true">{expanded ? "▾" : "▸"}</span>
                        <span>{row.displayName}</span>
                      </button>
                    </th>
                    {row.cells.map((cell, i) => (
                      <HeatCell key={weeks[i]} cell={cell} />
                    ))}
                    <td className="px-2 py-1 text-right">
                      <button
                        type="button"
                        data-testid="workload-rebalance"
                        aria-label={C.rebalanceFor(row.displayName)}
                        onClick={() => setRebalancing(row)}
                        className="inline-flex min-h-11 items-center rounded-md border border-line px-3 text-xs text-ink hover:bg-surface-raised"
                      >
                        {C.rebalance}
                      </button>
                    </td>
                  </tr>
                  {expanded
                    ? row.projects.map((project) => (
                        <tr
                          key={`${row.personId}:${project.projectId ?? "other"}`}
                          className="border-b border-line bg-surface-sunken text-xs"
                          data-testid="workload-project"
                        >
                          <th scope="row" className="py-1 pr-3 pl-8 text-left font-normal">
                            {project.projectId === null ? (
                              <span className="text-ink-muted">{C.otherCommitments}</span>
                            ) : (
                              <ProjectLink projectId={project.projectId} className="text-accent">
                                {project.projectName}
                              </ProjectLink>
                            )}
                          </th>
                          {project.hours.map((hours, i) => (
                            <td key={weeks[i]} className="px-2 py-1 text-right tabular-nums">
                              {hours > 0 ? assignmentsMessages.hours(formatHours(hours)) : ""}
                            </td>
                          ))}
                          <td />
                        </tr>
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
        {rebalancing ? <RebalanceList row={rebalancing} /> : null}
      </Sheet>
    </>
  );
}

function HeatCell({ cell }: { cell: WorkloadCell | null }) {
  if (!cell) return <td className="px-2 py-1" />;
  const tone = TONES[BAND_TONE[cell.band]].fill;
  return (
    <td className={`px-2 py-1 align-top ${tone}`} data-band={cell.band}>
      <span className="block text-xs font-semibold">{C.bands[cell.band]}</span>
      <span className="block text-xs tabular-nums">
        {C.load(formatHours(cell.demandHours), formatHours(cell.capacityHours))}
      </span>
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

function RebalanceList({ row }: { row: HeatmapRow }) {
  const projects = row.projects
    .map((project) => ({ ...project, total: project.hours.reduce((sum, h) => sum + h, 0) }))
    .filter((project) => project.total > 0);
  if (projects.length === 0) return <p className="text-sm text-ink-muted">{C.noProjects}</p>;
  return (
    <ul
      className="m-0 flex list-none flex-col divide-y divide-line p-0"
      data-testid="rebalance-list"
    >
      {projects.map((project) => (
        <li
          key={project.projectId ?? "other"}
          className="flex min-h-11 items-center justify-between gap-3 py-2 text-sm"
        >
          {project.projectId === null ? (
            <span className="text-ink-muted">{C.otherCommitments}</span>
          ) : (
            <ProjectLink projectId={project.projectId} className="font-medium text-accent">
              {project.projectName}
            </ProjectLink>
          )}
          <span className="tabular-nums text-ink-muted">
            {C.totalHours(formatHours(project.total))}
          </span>
        </li>
      ))}
    </ul>
  );
}
