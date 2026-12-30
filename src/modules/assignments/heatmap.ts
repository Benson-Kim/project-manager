import type { Workload, WorkloadCell, WorkloadSplit } from "./schemas/workload";

const DAY_MS = 86_400_000;

const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The weeks a heatmap shows: from the Monday of the viewer's week, `weeks` whole weeks on. */
export function workloadWindow(today: string, weeks: number): { from: string; to: string } {
  const ms = Date.parse(`${today}T00:00:00Z`);
  const sinceMonday = (new Date(ms).getUTCDay() + 6) % 7;
  const from = ms - sinceMonday * DAY_MS;
  return { from: toDay(from), to: toDay(from + (weeks * 7 - 1) * DAY_MS) };
}

/**
 * One line under a person: a named project; with no id, either the projects the reader cannot
 * open ("hidden") or work tied to no project ("work").
 */
export interface HeatmapProjectRow {
  key: string;
  kind: "project" | "hidden" | "work";
  projectId: number | null;
  projectName: string | null;
  weeks: (WeekLoad | null)[];
}

/** Work due in one week. Null hours means there is work and none of it is estimated. */
export interface WeekLoad {
  hours: number | null;
  projects: number;
}

/** How one week's work spreads over projects: all of them, and those other than the current one. */
export interface WeekShare {
  projects: number;
  otherProjects: number;
  otherHours: number | null;
}

export interface HeatmapRow {
  personId: number;
  displayName: string;
  cells: (WorkloadCell | null)[];
  shares: (WeekShare | null)[];
  projects: HeatmapProjectRow[];
}

/** Demand as a share of capacity, when there is capacity to measure it against. */
export function utilisation(cell: Pick<WorkloadCell, "capacityHours" | "demandHours">) {
  return cell.capacityHours > 0 ? Math.round((cell.demandHours / cell.capacityHours) * 100) : null;
}

const addHours = (a: number | null, b: number | null) => (a === null ? b : a + (b ?? 0));

const KIND_ORDER = { project: 0, hidden: 1, work: 2 } as const;

const kindOf = (split: Pick<WorkloadSplit, "projectId" | "projectCount">) =>
  split.projectId !== null ? "project" : split.projectCount > 0 ? "hidden" : "work";

/**
 * The proc's two sets laid out as a grid: one row per person, one column per week, and under
 * each person their hours split by project. The current project, when given, comes first; named
 * projects follow by name, then the projects the reader cannot open, then work with no project.
 */
export function buildHeatmap(
  workload: Workload,
  currentProjectId: number | null = null,
): { weeks: string[]; rows: HeatmapRow[] } {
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
      shares: weeks.map(() => null),
      projects: [],
    };
    row.cells[column.get(cell.weekStart)!] = cell;
    rows.set(cell.personId, row);
  }

  for (const split of workload.splits) {
    const row = rows.get(split.personId);
    if (!row) continue;
    const kind = kindOf(split);
    const key = split.projectId === null ? kind : String(split.projectId);
    let project = row.projects.find((p) => p.key === key);
    if (!project) {
      project = {
        key,
        kind,
        projectId: split.projectId,
        projectName: split.projectName,
        weeks: weeks.map(() => null),
      };
      row.projects.push(project);
    }
    const i = column.get(split.weekStart)!;
    project.weeks[i] = { hours: split.demandHours, projects: split.projectCount };

    const share = (row.shares[i] ??= { projects: 0, otherProjects: 0, otherHours: null });
    share.projects += split.projectCount;
    const elsewhere = split.projectId === null || split.projectId !== currentProjectId;
    if (split.projectCount > 0 && elsewhere) {
      share.otherProjects += split.projectCount;
      share.otherHours = addHours(share.otherHours, split.demandHours);
    }
  }

  const rank = (p: HeatmapProjectRow) =>
    p.projectId !== null && p.projectId === currentProjectId ? -1 : KIND_ORDER[p.kind];
  for (const row of rows.values())
    row.projects.sort(
      (a, b) =>
        rank(a) - rank(b) ||
        (a.projectName ?? "").localeCompare(b.projectName ?? "") ||
        (a.projectId ?? 0) - (b.projectId ?? 0),
    );

  return {
    weeks,
    rows: [...rows.values()].sort(
      (a, b) => a.displayName.localeCompare(b.displayName) || a.personId - b.personId,
    ),
  };
}

/** The hours of a line over every week shown; null when none of its work is estimated. */
export const totalHoursOf = (row: HeatmapProjectRow) =>
  row.weeks.reduce<number | null>((sum, week) => addHours(sum, week?.hours ?? null), null);

/** Hours to one decimal, without a trailing ".0". */
export const formatHours = (hours: number) => String(Math.round(hours * 10) / 10);
