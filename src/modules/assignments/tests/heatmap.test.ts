import { describe, expect, it } from "vitest";
import { buildHeatmap, formatHours, utilisation, workloadWindow } from "../heatmap";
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

  it("splits each person's hours by project, with other commitments last and unnamed", () => {
    const { rows } = buildHeatmap({
      cells: [cell(1, "Amina", "2026-12-07"), cell(1, "Amina", "2026-12-14")],
      splits: [
        {
          personId: 1,
          weekStart: "2026-12-07",
          projectId: null,
          projectName: null,
          demandHours: 4,
        },
        {
          personId: 1,
          weekStart: "2026-12-07",
          projectId: 9,
          projectName: "Clinic",
          demandHours: 6,
        },
        {
          personId: 1,
          weekStart: "2026-12-14",
          projectId: 9,
          projectName: "Clinic",
          demandHours: 2,
        },
        {
          personId: 1,
          weekStart: "2026-12-14",
          projectId: 3,
          projectName: "Bridge",
          demandHours: 1,
        },
        {
          personId: 5,
          weekStart: "2026-12-14",
          projectId: 3,
          projectName: "Bridge",
          demandHours: 9,
        },
      ],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.projects).toEqual([
      { projectId: 3, projectName: "Bridge", hours: [0, 1] },
      { projectId: 9, projectName: "Clinic", hours: [6, 2] },
      { projectId: null, projectName: null, hours: [4, 0] },
    ]);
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
