import { describe, expect, it } from "vitest";
import type { WbsEntry } from "../payload";
import { planWbs, type LocalWbs, type PlanInput } from "../planner";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const EXPORTED_AT = Date.parse("2026-12-01T10:00:00.000Z");
const BEFORE = Date.parse("2026-11-30T10:00:00.000Z");
const AFTER = Date.parse("2026-12-02T10:00:00.000Z");

const entry = (uid: string, over: Partial<WbsEntry> = {}): WbsEntry => ({
  uid,
  parentUid: null,
  title: "Task",
  requestedDate: null,
  startDate: null,
  deadline: null,
  actualDate: null,
  priority: null,
  status: null,
  color: null,
  isMilestone: false,
  budget: null,
  note: null,
  ...over,
});

const local = (uid: string, over: Partial<LocalWbs> = {}): LocalWbs => ({
  id: 10,
  uid,
  parentUid: null,
  title: "Task",
  requestedDate: null,
  startDate: null,
  deadline: null,
  actualDate: null,
  priority: null,
  status: null,
  color: null,
  isMilestone: false,
  budget: null,
  note: null,
  hasChildren: false,
  assigneeIds: null,
  isDeleted: false,
  updatedAtMs: BEFORE,
  rowVer: 3,
  ...over,
});

const plan = (over: Partial<PlanInput>) =>
  planWbs({
    local: [],
    localDependencies: [],
    entries: [],
    dependencies: [],
    priorities: ["High", "Low"],
    statuses: ["Open", "Done"],
    exportedAtMs: EXPORTED_AT,
    ...over,
  });

describe("planWbs: new rows", () => {
  it("creates parents before children whatever order the file lists them", () => {
    const result = plan({ entries: [entry(B, { parentUid: A }), entry(A)] });
    expect(result.creates.map((op) => op.uid)).toEqual([A, B]);
    expect(result.report.added).toBe(2);
  });

  it("drops a row whose parent is neither in the file nor here", () => {
    const result = plan({ entries: [entry(B, { parentUid: A })] });
    expect(result.creates).toEqual([]);
    expect(result.report.dropped.total).toBe(1);
  });

  it("hangs a new row under a parent that already exists here", () => {
    const result = plan({ local: [local(A)], entries: [entry(B, { parentUid: A })] });
    expect(result.creates.map((op) => op.parentUid)).toEqual([A]);
  });

  it("drops a duplicate uid in the file after the first", () => {
    const result = plan({ entries: [entry(A), entry(A, { title: "Again" })] });
    expect(result.creates).toHaveLength(1);
    expect(result.report.dropped.total).toBe(1);
  });

  it("clears a request date and a start date that fall after the deadline, and says so", () => {
    const result = plan({
      entries: [
        entry(A, { requestedDate: "2026-12-20", startDate: "2026-12-15", deadline: "2026-12-10" }),
      ],
    });
    expect(result.creates[0]).toMatchObject({
      requestedDate: null,
      startDate: null,
      deadline: "2026-12-10",
    });
    expect(result.report.dropped.total).toBe(1);
  });

  it("keeps a milestone only when it starts and ends on one day", () => {
    const ok = plan({
      entries: [entry(A, { isMilestone: true, startDate: "2026-12-10", deadline: "2026-12-10" })],
    });
    const bad = plan({
      entries: [entry(A, { isMilestone: true, startDate: "2026-12-09", deadline: "2026-12-10" })],
    });
    expect(ok.creates[0]?.isMilestone).toBe(true);
    expect(bad.creates[0]?.isMilestone).toBe(false);
    expect(bad.report.dropped.total).toBe(1);
  });

  it("matches a priority or status to the local label and refuses an unknown one", () => {
    const result = plan({ entries: [entry(A, { priority: "high", status: "Nonsense" })] });
    expect(result.creates[0]).toMatchObject({ priority: "High", status: null });
    expect(result.report.dropped.total).toBe(1);
  });

  it("turns a blank note into none", () => {
    expect(plan({ entries: [entry(A, { note: "  " })] }).creates[0]?.note).toBeNull();
  });

  it("copes with a very deep chain without overflowing the stack", () => {
    const entries = Array.from({ length: 3000 }, (_, index) =>
      entry(`00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, {
        parentUid:
          index === 0 ? null : `00000000-0000-4000-8000-${String(index - 1).padStart(12, "0")}`,
      }),
    );
    expect(plan({ entries }).creates).toHaveLength(3000);
  });
});

describe("planWbs: rows that exist here", () => {
  it("leaves a row changed here after the file was made, and reports it", () => {
    const result = plan({
      local: [local(A, { updatedAtMs: AFTER })],
      entries: [entry(A, { title: "Renamed" })],
    });
    expect(result.updates).toEqual([]);
    expect(result.report.keptLocal.total).toBe(1);
  });

  it("leaves a row deleted here deleted, and reports it", () => {
    const result = plan({ local: [local(A, { isDeleted: true })], entries: [entry(A)] });
    expect(result.creates).toEqual([]);
    expect(result.report.keptDeleted.total).toBe(1);
  });

  it("counts an identical row as unchanged", () => {
    const result = plan({ local: [local(A)], entries: [entry(A)] });
    expect(result.updates).toEqual([]);
    expect(result.report.unchanged).toBe(1);
  });

  it("renames through the narrow step when only the title differs", () => {
    const result = plan({ local: [local(A)], entries: [entry(A, { title: "Renamed" })] });
    expect(result.updates[0]).toMatchObject({ rename: "Renamed", full: null });
    expect(result.report.updated).toBe(1);
  });

  it("never blanks a local value with an empty one in the file", () => {
    const result = plan({
      local: [
        local(A, {
          priority: "High",
          color: "red",
          actualDate: "2026-11-01",
          budget: 5,
          note: "keep",
        }),
      ],
      entries: [entry(A)],
    });
    expect(result.updates).toEqual([]);
  });

  it("uses the full update when a priority, colour or budget changes, and keeps the local assignees", () => {
    const result = plan({
      local: [local(A, { assigneeIds: "[1,2]" })],
      entries: [entry(A, { priority: "High", budget: 12 })],
    });
    expect(result.updates[0]?.full).toMatchObject({
      priority: "High",
      budget: 12,
      budgetSet: true,
      colorSet: false,
      assigneeIds: "[1,2]",
    });
  });

  it("moves dates and leaves the request date alone", () => {
    const result = plan({
      local: [
        local(A, { requestedDate: "2026-12-01", startDate: "2026-12-02", deadline: "2026-12-03" }),
      ],
      entries: [
        entry(A, { requestedDate: "2026-12-09", startDate: "2026-12-04", deadline: "2026-12-06" }),
      ],
    });
    expect(result.updates[0]?.dates).toEqual({ startDate: "2026-12-04", deadline: "2026-12-06" });
    expect(result.updates[0]?.full).toBeNull();
  });

  it("refuses dates that fall before the local request date", () => {
    const result = plan({
      local: [
        local(A, { requestedDate: "2026-12-10", startDate: "2026-12-11", deadline: "2026-12-12" }),
      ],
      entries: [entry(A, { startDate: "2026-12-02", deadline: "2026-12-04" })],
    });
    expect(result.updates).toEqual([]);
    expect(result.report.dropped.total).toBe(1);
  });

  it("skips dates, milestone and budget on a row that has children", () => {
    const result = plan({
      local: [local(A, { hasChildren: true, startDate: "2026-12-02", deadline: "2026-12-03" })],
      entries: [
        entry(A, {
          startDate: "2026-12-04",
          deadline: "2026-12-06",
          budget: 9,
          isMilestone: false,
        }),
      ],
    });
    expect(result.updates).toEqual([]);
  });

  it("treats a local row as a parent once the file adds a child under it", () => {
    const result = plan({
      local: [local(A, { startDate: "2026-12-02", deadline: "2026-12-03" })],
      entries: [
        entry(A, { startDate: "2026-12-04", deadline: "2026-12-06" }),
        entry(B, { parentUid: A }),
      ],
    });
    expect(result.updates).toEqual([]);
    expect(result.creates).toHaveLength(1);
  });

  it("ends a milestone before moving it and makes one only on a single day", () => {
    const ends = plan({
      local: [local(A, { isMilestone: true, startDate: "2026-12-02", deadline: "2026-12-02" })],
      entries: [entry(A, { startDate: "2026-12-02", deadline: "2026-12-05", isMilestone: false })],
    });
    expect(ends.updates[0]).toMatchObject({ endMilestone: true });
    const makes = plan({
      local: [local(A, { startDate: "2026-12-02", deadline: "2026-12-02" })],
      entries: [entry(A, { startDate: "2026-12-02", deadline: "2026-12-02", isMilestone: true })],
    });
    expect(makes.updates[0]).toMatchObject({ makeMilestone: true });
  });

  it("sets a note only when the file has one that differs", () => {
    expect(
      plan({ local: [local(A)], entries: [entry(A, { note: "hello" })] }).updates[0]?.note,
    ).toBe("hello");
    expect(
      plan({ local: [local(A, { note: "hello" })], entries: [entry(A, { note: "hello" })] })
        .updates,
    ).toEqual([]);
  });
});

describe("planWbs: dependency links", () => {
  const link = (predecessorUid: string, successorUid: string) => ({
    predecessorUid,
    successorUid,
    type: "FS" as const,
    lagDays: 0,
  });

  it("adds a link between rows that both exist and skips one already there", () => {
    const rows = [local(A), local(B, { id: 11 })];
    const added = plan({ local: rows, dependencies: [link(A, B)] });
    expect(added.links).toHaveLength(1);
    const present = plan({
      local: rows,
      localDependencies: [{ predecessorUid: A, successorUid: B }],
      dependencies: [link(A, B)],
    });
    expect(present.links).toEqual([]);
  });

  it("ignores a link whose end is in neither the file nor here", () => {
    expect(plan({ local: [local(A)], dependencies: [link(A, B)] }).links).toEqual([]);
  });

  it("refuses a self link, a parent link and a link that closes a cycle, and reports each", () => {
    const rows = [local(A), local(B, { id: 11, parentUid: A }), local(C, { id: 12 })];
    const result = plan({
      local: rows,
      localDependencies: [{ predecessorUid: B, successorUid: C }],
      dependencies: [link(A, A), link(A, B), link(C, B)],
    });
    expect(result.links).toEqual([]);
    expect(result.report.dropped.total).toBe(3);
  });

  it("refuses a link into a row kept as it is here", () => {
    const result = plan({
      local: [local(A), local(B, { id: 11, updatedAtMs: AFTER })],
      entries: [entry(A), entry(B)],
      dependencies: [link(A, B)],
    });
    expect(result.links).toEqual([]);
    expect(result.report.dropped.total).toBe(1);
  });

  it("links rows created in the same file", () => {
    const result = plan({ entries: [entry(A), entry(B)], dependencies: [link(A, B)] });
    expect(result.links).toHaveLength(1);
  });
});
