import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/reports",
  useSearchParams: () => new URLSearchParams(),
}));

import { ProjectRow, RebalanceList, WorkloadHeatmap } from "../components/workload-heatmap";
import { buildHeatmap } from "../heatmap";
import type { Workload, WorkloadSplit } from "../schemas/workload";

const WEEK = "2026-12-28";

const split = (
  projectId: number | null,
  demandHours: number | null,
  projectCount = 1,
): WorkloadSplit => ({
  personId: 1,
  weekStart: WEEK,
  projectId,
  projectName: projectId === null ? null : `Project ${projectId}`,
  demandHours,
  projectCount,
});

const workload = (splits: WorkloadSplit[]): Workload => ({
  cells: [
    {
      personId: 1,
      displayName: "Amina",
      weekStart: WEEK,
      capacityHours: 40,
      demandHours: splits.reduce((sum, s) => sum + (s.demandHours ?? 0), 0),
      actualHours: 0,
      unestimatedCount: 0,
      band: "ok",
    },
  ],
  splits,
});

const grid = (splits: WorkloadSplit[], currentProjectId: number | null = null) => {
  const { weeks, rows } = buildHeatmap(workload(splits), currentProjectId);
  return renderToStaticMarkup(createElement(WorkloadHeatmap, { weeks, rows, currentProjectId }));
};

const breakdown = (splits: WorkloadSplit[], currentProjectId: number | null = null) => {
  const { weeks, rows } = buildHeatmap(workload(splits), currentProjectId);
  return rows[0]!.projects.map((project) =>
    renderToStaticMarkup(createElement(ProjectRow, { project, weeks, currentProjectId })).replace(
      /<[^>]+>/g,
      "|",
    ),
  );
};

const rebalance = (splits: WorkloadSplit[]) =>
  renderToStaticMarkup(
    createElement(RebalanceList, {
      row: buildHeatmap(workload(splits)).rows[0]!,
      currentProjectId: null,
    }),
  );

describe("a person's week across projects", () => {
  it("says on the reports page how many projects the hours are across", () => {
    const html = grid([split(2, 12), split(3, null), split(null, 20, 1)]);
    expect(html).toContain("32 of 40 h");
    expect(html).toContain("across 3 projects");
    expect(grid([split(2, 12)])).not.toContain("across");
  });

  it("says on a project page how much of it is other projects", () => {
    expect(grid([split(2, 12), split(3, 8), split(null, 12, 1)], 2)).toContain(
      "includes 20 h from 2 other projects",
    );
    expect(grid([split(2, 12), split(3, 8)], 2)).toContain("includes 8 h from 1 other project<");
    expect(grid([split(2, 12), split(3, null), split(null, null, 1)], 2)).toContain(
      "includes 2 other projects",
    );
    expect(grid([split(3, null)], 2)).toContain("includes 1 other project<");
    expect(grid([split(2, 12), split(null, null, 0)], 2)).not.toContain("includes");
  });

  it("words the unnamed rows for hidden projects, project-less work, and both", () => {
    const hidden = breakdown([split(null, 12, 2)]);
    expect(hidden).toHaveLength(1);
    expect(hidden[0]).toContain("Other projects");
    expect(hidden[0]).toContain("12 h in 2 projects");

    const own = breakdown([split(null, null, 0)]);
    expect(own).toHaveLength(1);
    expect(own[0]).toContain("Other work");
    expect(own[0]).toContain("No estimate");
    expect(own[0]).not.toContain("project");

    const both = breakdown([split(null, null, 1), split(null, null, 0)]);
    expect(both[0]).toContain("No estimate in 1 project");
    expect(both[1]).toContain("Other work");
  });

  it("marks the current project and lists it first", () => {
    const [first, second] = breakdown([split(3, 8), split(5, null)], 5);
    expect(first).toContain("Project 5");
    expect(first).toContain("(this project)");
    expect(first).toContain("No estimate");
    expect(second).not.toContain("(this project)");
  });

  it("lists a project with only unestimated work when rebalancing", () => {
    const html = rebalance([split(2, 12), split(3, null)]);
    expect(html).toContain("Project 3");
    expect(html).toContain("No estimate");
    expect(html).toContain("12 h over these weeks");
    expect(html).not.toContain("No assigned work");
    expect(rebalance([split(3, null)])).not.toContain("No assigned work");
    expect(rebalance([])).toContain("No assigned work in these weeks.");
  });
});
