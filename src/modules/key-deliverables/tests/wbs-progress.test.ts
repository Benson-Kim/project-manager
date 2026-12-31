import { describe, expect, it } from "vitest";
import {
  buildWbs,
  EQUAL_ROLLUP,
  itemEffort,
  itemProgress,
  planBudget,
  planProgress,
  requirementsProgress,
  rolledBudget,
  rolledEffort,
  statusToCompletion,
  weightedMean,
  type ProgressRollup,
  type WbsItem,
  type WbsRequirement,
} from "../schemas/wbs";
import { calendarFor, EVERY_DAY } from "../schemas/work-calendar";

/** Progress from met ticks, budget roll-up and effort (ADR-0052). */

function item(id: number, parentId: number | null, more: Partial<WbsItem> = {}): WbsItem {
  return {
    id,
    parentId,
    sortOrder: id,
    name: `Item ${id}`,
    requestedDate: null,
    start: null,
    end: null,
    actualDate: null,
    status: null,
    priority: null,
    color: null,
    isMilestone: false,
    assigneeNames: null,
    assignees: [],
    requirements: [],
    budget: null,
    note: null,
    rowVer: id,
    ...more,
  };
}

function req(id: number, more: Partial<WbsRequirement> = {}): WbsRequirement {
  return {
    id,
    type: "FR",
    ref: `FR-${id}`,
    text: `R${id}`,
    isMet: false,
    sortOrder: id,
    rowVer: id,
    placeRowVer: id,
    parentId: null,
    moscow: null,
    criteria: null,
    estimateDays: null,
    ownerId: null,
    ownerName: null,
    ...more,
  };
}

describe("requirementsProgress", () => {
  it("is null for an item with no requirements, so the status decides", () => {
    expect(requirementsProgress([])).toBeNull();
  });

  it("is the share of met requirements when none nests", () => {
    expect(requirementsProgress([req(1, { isMet: true }), req(2), req(3), req(4)])).toBe(25);
    expect(requirementsProgress([req(1, { isMet: true })])).toBe(100);
  });

  it("averages a parent's allocated sub-requirements and ignores the parent's own tick", () => {
    // FR-1 (ticked) has FR-1.1 met and FR-1.2 not: FR-1 counts as 50. FR-2 unmet: 0. Item: 25.
    const list = [
      req(1, { isMet: true }),
      req(11, { parentId: 1, isMet: true }),
      req(12, { parentId: 1 }),
      req(2),
    ];
    expect(requirementsProgress(list)).toBe(25);
  });

  it("treats a sub-requirement whose parent is not allocated here as a top", () => {
    expect(requirementsProgress([req(11, { parentId: 1, isMet: true }), req(2)])).toBe(50);
  });

  it("nests more than one level", () => {
    const list = [
      req(1),
      req(11, { parentId: 1 }),
      req(111, { parentId: 11, isMet: true }),
      req(112, { parentId: 11 }),
      req(12, { parentId: 1, isMet: true }),
    ];
    // FR-1.1 = 50, FR-1.2 = 100, FR-1 = 75.
    expect(requirementsProgress(list)).toBe(75);
  });
});

describe("what cannot be finished", () => {
  it("leaves needs out: with nothing to meet, the status decides", () => {
    expect(requirementsProgress([req(1, { type: "BR" })])).toBeNull();
    expect(requirementsProgress([req(1, { type: "BR" }), req(2, { isMet: true })])).toBe(100);
  });

  it("gives a parent no weight for its cancelled sub-items, unless all of them are", () => {
    const rollup: ProgressRollup = { mode: "Effort", calendar: EVERY_DAY };
    const plan = (other: Partial<WbsItem>) => {
      const wbs = buildWbs([
        item(1, null),
        item(2, 1, { status: "Completed", plannedHours: 10 }),
        item(3, 1, { status: "Cancelled", plannedHours: 90 }),
        item(4, null, { plannedHours: 10, ...other }),
      ]);
      return planProgress(wbs, itemProgress(wbs, rollup), rollup);
    };
    expect(plan({})).toBe(50);
  });
});

describe("itemProgress", () => {
  it("uses met ticks where an item has requirements and the status where it has none", () => {
    const wbs = buildWbs([
      item(1, null, { requirements: [req(1, { isMet: true }), req(2)], status: "Completed" }),
      item(2, null, { status: "In Progress" }),
      item(3, null),
    ]);
    const progress = itemProgress(wbs, EQUAL_ROLLUP);
    expect(progress.get(1)).toBe(50);
    expect(progress.get(2)).toBe(statusToCompletion("In Progress"));
    expect(progress.get(3)).toBe(0);
  });

  it("makes a parent the average of its sub-items, whatever its own status or requirements", () => {
    const wbs = buildWbs([
      item(1, null, { status: "Completed", requirements: [req(9)] }),
      item(2, 1, { status: "Completed" }),
      item(3, 1, { requirements: [req(1), req(2, { isMet: true })] }),
      item(4, 3),
      item(5, 3, { status: "Completed" }),
    ]);
    const progress = itemProgress(wbs, EQUAL_ROLLUP);
    expect(progress.get(3)).toBe(50);
    expect(progress.get(1)).toBe(75);
    expect(planProgress(wbs, progress, EQUAL_ROLLUP)).toBe(75);
  });

  it("reads an empty plan as 0", () => {
    const wbs = buildWbs([]);
    expect(planProgress(wbs, itemProgress(wbs, EQUAL_ROLLUP), EQUAL_ROLLUP)).toBe(0);
  });
});

describe("rolledBudget", () => {
  it("keeps a leaf's own budget and sums a parent's from its sub-items", () => {
    const wbs = buildWbs([
      item(1, null, { budget: 999 }),
      item(2, 1, { budget: 100.1 }),
      item(3, 1, { budget: 200.2 }),
      item(4, null, { budget: 50 }),
    ]);
    const budgets = rolledBudget(wbs);
    // A parent's stored budget is not shown: the procs refuse one, as they do its dates.
    expect(budgets.get(1)).toBe(300.3);
    expect(budgets.get(4)).toBe(50);
    expect(planBudget(wbs, budgets)).toBe(350.3);
  });

  it("is null where nothing in the branch has a budget, never 0", () => {
    const wbs = buildWbs([item(1, null), item(2, 1), item(3, null, { budget: 0 })]);
    const budgets = rolledBudget(wbs);
    expect(budgets.get(1)).toBeNull();
    expect(budgets.get(3)).toBe(0);
    expect(planBudget(buildWbs([item(1, null)]), rolledBudget(buildWbs([item(1, null)])))).toBe(
      null,
    );
  });
});

describe("itemEffort", () => {
  it("sums the estimates that are set, to one decimal, and is null when none is", () => {
    expect(itemEffort([req(1, { estimateDays: 1.2 }), req(2, { estimateDays: 2.1 }), req(3)])).toBe(
      3.3,
    );
    expect(itemEffort([req(1)])).toBeNull();
    expect(itemEffort([])).toBeNull();
  });
});

describe("rolledEffort", () => {
  it("adds a parent's own estimates to its sub-items' rolled effort", () => {
    const wbs = buildWbs([
      item(1, null, { requirements: [req(1, { estimateDays: 0.5 })] }),
      item(2, 1, { requirements: [req(2, { estimateDays: 1.2 })] }),
      item(3, 1),
      item(4, 3, { requirements: [req(3, { estimateDays: 2.1 }), req(4)] }),
    ]);
    const effort = rolledEffort(wbs);
    expect(effort.get(4)).toBe(2.1);
    expect(effort.get(3)).toBe(2.1);
    expect(effort.get(2)).toBe(1.2);
    expect(effort.get(1)).toBe(3.8);
  });

  it("is null where nothing in the branch has an estimate, never 0", () => {
    const wbs = buildWbs([
      item(1, null, { requirements: [req(1)] }),
      item(2, 1),
      item(3, null, { requirements: [req(2, { estimateDays: 0 })] }),
    ]);
    const effort = rolledEffort(wbs);
    expect(effort.get(1)).toBeNull();
    expect(effort.get(2)).toBeNull();
    expect(effort.get(3)).toBe(0);
  });
});

describe("statusToCompletion", () => {
  it("counts Blocked as far along as On Hold", () => {
    expect(statusToCompletion("Blocked")).toBe(statusToCompletion("On Hold"));
    expect(statusToCompletion("Blocked")).toBe(20);
  });
});

describe("weighted progress (migration 131)", () => {
  const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
  const duration: ProgressRollup = { mode: "Duration", calendar: EVERY_DAY };

  it("does not read a 1-day item done beside a 120-day one not started as half done", () => {
    const wbs = buildWbs([
      item(1, null),
      item(2, 1, { start: day("2026-01-01"), end: day("2026-01-01"), status: "Completed" }),
      item(3, 1, { start: day("2026-01-02"), end: day("2026-05-01") }),
    ]);
    const progress = itemProgress(wbs, duration);
    expect(progress.get(1)).toBeCloseTo(100 / 121, 6);
    expect(progress.get(1)).not.toBe(50);
    expect(itemProgress(wbs, EQUAL_ROLLUP).get(1)).toBe(50);
  });

  it("leaves a cancelled sub-item out of its parent and out of the plan", () => {
    const wbs = buildWbs([
      item(1, null),
      item(2, 1, { status: "Completed" }),
      item(3, 1, { status: "Cancelled" }),
      item(4, null, { status: "Cancelled" }),
    ]);
    const progress = itemProgress(wbs, EQUAL_ROLLUP);
    expect(progress.get(1)).toBe(100);
    expect(planProgress(wbs, progress, EQUAL_ROLLUP)).toBe(100);
  });

  it("reads a parent whose sub-items are all cancelled by its own status", () => {
    const wbs = buildWbs([
      item(1, null, { status: "In Progress", percentComplete: 90 }),
      item(2, 1, { status: "Cancelled" }),
    ]);
    expect(itemProgress(wbs, EQUAL_ROLLUP).get(1)).toBe(50);
  });

  it("takes a stated percent over the requirements and the status", () => {
    const wbs = buildWbs([
      item(1, null, {
        status: "Completed",
        requirements: [req(1, { isMet: true })],
        percentComplete: 30,
      }),
      item(2, null, { status: "Completed", percentComplete: null }),
    ]);
    const progress = itemProgress(wbs, EQUAL_ROLLUP);
    expect(progress.get(1)).toBe(30);
    expect(progress.get(2)).toBe(100);
  });

  it("weighs by planned hours or by budget, filling a missing weight with the mean of the rest", () => {
    const items = [
      item(1, null),
      item(2, 1, { percentComplete: 100, plannedHours: 30, budget: 100 }),
      item(3, 1, { percentComplete: 0, plannedHours: 10, budget: 300 }),
      item(4, 1, { percentComplete: 0, plannedHours: null, budget: null }),
    ];
    const wbs = buildWbs(items);
    // Hours 30, 10 and the mean 20: 3000 / 60.
    expect(itemProgress(wbs, { mode: "Effort", calendar: EVERY_DAY }).get(1)).toBe(50);
    // Budgets 100, 300 and the mean 200: 10000 / 600.
    expect(itemProgress(wbs, { mode: "Budget", calendar: EVERY_DAY }).get(1)).toBeCloseTo(
      100 / 6,
      6,
    );
  });

  it("counts only working days when the project works Monday to Friday", () => {
    const wbs = buildWbs([
      item(1, null),
      // Friday to Monday: two working days, four calendar days.
      item(2, 1, { start: day("2026-01-02"), end: day("2026-01-05"), percentComplete: 100 }),
      item(3, 1, { start: day("2026-01-06"), end: day("2026-01-07"), percentComplete: 0 }),
    ]);
    const monFri = { mode: "Duration" as const, calendar: calendarFor("MonFri", 62, []) };
    expect(itemProgress(wbs, monFri).get(1)).toBe(50);
    expect(itemProgress(wbs, duration).get(1)).toBeCloseTo(200 / 3, 6);
  });

  it("weighs requirements by their estimates", () => {
    expect(
      requirementsProgress([
        req(1, { isMet: true, estimateDays: 3 }),
        req(2, { isMet: false, estimateDays: 1 }),
      ]),
    ).toBe(75);
  });

  it("falls back to equal weights when every weight is missing or zero", () => {
    expect(weightedMean([])).toBeNull();
    expect(
      weightedMean([
        { value: 100, weight: 0 },
        { value: 0, weight: 0 },
      ]),
    ).toBe(50);
    expect(
      weightedMean([
        { value: 100, weight: null },
        { value: 0, weight: null },
      ]),
    ).toBe(50);
  });
});
