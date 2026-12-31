import { describe, expect, it } from "vitest";
import { buildHeatmap, formatHours, totalHoursOf, utilisation, workloadWindow } from "../heatmap";
import type { WorkloadCell } from "../schemas/workload";

const cell = (
  personId: number,
  displayName: string,
  weekStart: string,
  extra: Partial<WorkloadCell> = {},
): WorkloadCell => ({
  personId,
  displayName,
  weekStart,
  capacityHours: 40,
  demandHours: 30,
  actualHours: 0,
  unestimatedCount: 0,
  band: "ok",
  ...extra,
});

describe("workloadWindow", () => {
  it("starts on the Monday of the viewer's week", () => {
    expect(workloadWindow("2026-12-10", 2)).toEqual({ from: "2026-12-07", to: "2026-12-20" });
    expect(workloadWindow("2026-12-13", 1)).toEqual({ from: "2026-12-07", to: "2026-12-13" });
    expect(workloadWindow("2026-12-07", 1)).toEqual({ from: "2026-12-07", to: "2026-12-13" });
  });
});

describe("utilisation", () => {
  it("is demand over capacity, and nothing when there is no capacity", () => {
    expect(utilisation({ capacityHours: 40, demandHours: 42 })).toBe(105);
    expect(utilisation({ capacityHours: 0, demandHours: 8 })).toBeNull();
  });
});

describe("buildHeatmap", () => {
  it("lays people out by name with a column per week, gaps left empty", () => {
    const { weeks, rows } = buildHeatmap({
      cells: [
        cell(2, "Zawadi", "2026-12-14"),
        cell(1, "Amina", "2026-12-07"),
        cell(1, "Amina", "2026-12-14", { band: "over" }),
      ],
      splits: [],
    });
    expect(weeks).toEqual(["2026-12-07", "2026-12-14"]);
    expect(rows.map((r) => r.displayName)).toEqual(["Amina", "Zawadi"]);
    expect(rows[0]?.cells.map((c) => c?.band)).toEqual(["ok", "over"]);
    expect(rows[1]?.cells[0]).toBeNull();
  });

  const split = (
    weekStart: string,
    projectId: number | null,
    demandHours: number | null,
    projectCount = 1,
    personId = 1,
  ) => ({
    personId,
    weekStart,
    projectId,
    projectName: projectId === null ? null : projectId === 9 ? "Clinic" : "Bridge",
    demandHours,
    projectCount,
  });
  const cells = [cell(1, "Amina", "2026-12-07"), cell(1, "Amina", "2026-12-14")];

  it("splits hours by project: named, then those the reader cannot open, then no project", () => {
    const { rows } = buildHeatmap({
      cells,
      splits: [
        split("2026-12-07", null, null, 0),
        split("2026-12-07", null, 4, 2),
        split("2026-12-07", 9, 6),
        split("2026-12-14", 9, 2),
        split("2026-12-14", 3, null),
        split("2026-12-14", 3, 9, 1, 5),
      ],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.projects.map((p) => [p.key, p.kind, p.weeks])).toEqual([
      ["3", "project", [null, { hours: null, projects: 1 }]],
      [
        "9",
        "project",
        [
          { hours: 6, projects: 1 },
          { hours: 2, projects: 1 },
        ],
      ],
      ["hidden", "hidden", [{ hours: 4, projects: 2 }, null]],
      ["work", "work", [{ hours: null, projects: 0 }, null]],
    ]);
    expect(rows[0]?.projects.map(totalHoursOf)).toEqual([null, 8, 4, null]);
  });

  it("counts the week's projects, and apart from them those other than the current one", () => {
    const workload = {
      cells,
      splits: [
        split("2026-12-07", 9, 6),
        split("2026-12-07", 3, 5),
        split("2026-12-07", null, 15, 2),
        split("2026-12-07", null, null, 0),
        split("2026-12-14", 9, 2),
      ],
    };
    const [row] = buildHeatmap(workload, 9).rows;
    expect(row?.shares).toEqual([
      { projects: 4, otherProjects: 3, otherHours: 20 },
      { projects: 1, otherProjects: 0, otherHours: null },
    ]);
    expect(row?.projects[0]?.projectId).toBe(9);
    expect(buildHeatmap(workload).rows[0]?.shares[0]?.projects).toBe(4);
  });

  it("counts no project for work that has none", () => {
    const [row] = buildHeatmap({ cells, splits: [split("2026-12-07", null, null, 0)] }, 9).rows;
    expect(row?.shares[0]).toEqual({ projects: 0, otherProjects: 0, otherHours: null });
  });

  it("returns an empty grid for no data", () => {
    expect(buildHeatmap({ cells: [], splits: [] })).toEqual({ weeks: [], rows: [] });
  });
});

describe("formatHours", () => {
  it("rounds to a tenth and drops a trailing zero", () => {
    expect(formatHours(7.25)).toBe("7.3");
    expect(formatHours(8)).toBe("8");
  });
});
