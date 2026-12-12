import type { Workload, WorkloadCell } from "./schemas/workload";

const DAY_MS = 86_400_000;

const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The weeks a heatmap shows: from the Monday of the viewer's week, `weeks` whole weeks on. */
export function workloadWindow(today: string, weeks: number): { from: string; to: string } {
  const ms = Date.parse(`${today}T00:00:00Z`);
  const sinceMonday = (new Date(ms).getUTCDay() + 6) % 7;
  const from = ms - sinceMonday * DAY_MS;
  return { from: toDay(from), to: toDay(from + (weeks * 7 - 1) * DAY_MS) };
}

export interface HeatmapProjectRow {
  /** Null is the reader's "other commitments": work on projects they cannot open. */
  projectId: number | null;
  projectName: string | null;
  hours: number[];
}

export interface HeatmapRow {
  personId: number;
  displayName: string;
  cells: (WorkloadCell | null)[];
  projects: HeatmapProjectRow[];
}

/** Demand as a share of capacity, when there is capacity to measure it against. */
export function utilisation(cell: Pick<WorkloadCell, "capacityHours" | "demandHours">) {
  return cell.capacityHours > 0 ? Math.round((cell.demandHours / cell.capacityHours) * 100) : null;
}

/**
 * The proc's two sets laid out as a grid: one row per person, one column per week, and under
 * each person their hours split by project. Named projects come by name; the "other commitments"
 * row, when there is one, comes last, so it reads as what is left over.
 */
export function buildHeatmap(workload: Workload): { weeks: string[]; rows: HeatmapRow[] } {
  const weeks = [
    ...new Set([...workload.cells, ...workload.splits].map((x) => x.weekStart)),
  ].sort();
  const column = new Map(weeks.map((week, i) => [week, i]));
  const rows = new Map<number, HeatmapRow>();

  for (const cell of workload.cells) {
    const row = rows.get(cell.personId) ?? {
      personId: cell.personId,
      displayName: cell.displayName,
      cells: weeks.map(() => null),
      projects: [],
    };
    row.cells[column.get(cell.weekStart)!] = cell;
    rows.set(cell.personId, row);
  }

  for (const split of workload.splits) {
    const row = rows.get(split.personId);
    if (!row) continue;
    let project = row.projects.find((p) => p.projectId === split.projectId);
    if (!project) {
      project = {
        projectId: split.projectId,
        projectName: split.projectName,
        hours: weeks.map(() => 0),
      };
      row.projects.push(project);
    }
    project.hours[column.get(split.weekStart)!] += split.demandHours;
  }

  for (const row of rows.values())
    row.projects.sort((a, b) =>
      a.projectId === null
        ? 1
        : b.projectId === null
          ? -1
          : (a.projectName ?? "").localeCompare(b.projectName ?? "") || a.projectId - b.projectId,
    );

  return {
    weeks,
    rows: [...rows.values()].sort(
      (a, b) => a.displayName.localeCompare(b.displayName) || a.personId - b.personId,
    ),
  };
}

/** Hours to one decimal, without a trailing ".0". */
export const formatHours = (hours: number) => String(Math.round(hours * 10) / 10);
