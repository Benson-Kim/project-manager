import { describe, expect, it, vi } from "vitest";
import type { RegisterColumn } from "@/lib/custom-columns/register";
import {
  NO_DRAFTS,
  asOpened,
  columnSteps,
  hasBlankName,
  moveAddedColumns,
  namesAfter,
  type ColumnDrafts,
  type ColumnsNow,
  type CustomColumnActionSet,
} from "../column-drafts";

const column = (id: number, over: Partial<RegisterColumn> = {}): RegisterColumn => ({
  ColumnId: id,
  Name: `Added ${id}`,
  Kind: "text",
  SortOrder: id,
  RowVer: id * 10,
  HasValues: false,
  Options: [],
  ...over,
});

const NOW: ColumnsNow = {
  projectId: 2,
  everyProject: false,
  builtIns: [
    { key: "Task", name: "Task" },
    { key: "Requester", name: "Requester" },
  ],
  labels: [{ ColumnKey: "Requester", Label: "Asked by", RowVer: 7 }],
  columns: [],
};

function fakeActions() {
  const ok = () => vi.fn(async (_input: unknown) => ({ ok: true as const, data: null }));
  return {
    setLabel: ok(),
    clearLabel: ok(),
    createColumn: ok(),
    deleteColumn: ok(),
    createChoice: ok(),
    renameChoice: ok(),
    deleteChoice: ok(),
    setColumnKind: ok(),
    saveOwnNames: ok(),
    renameColumn: vi.fn(async (_input: unknown) => ({
      ok: true as const,
      data: column(1, { RowVer: 99 }),
    })),
    moveColumn: vi.fn(async (_input: unknown) => ({
      ok: true as const,
      data: [] as RegisterColumn[],
    })),
  } satisfies CustomColumnActionSet;
}

async function saveAll(now: ColumnsNow, drafts: ColumnDrafts, actions: CustomColumnActionSet) {
  let left = drafts;
  for (const step of columnSteps(now, drafts, actions)) {
    await step.run();
    left = step.saved(left);
  }
  return left;
}

describe("saving a list's columns at once", () => {
  it("sends only what changed, and leaves nothing waiting", async () => {
    const actions = fakeActions();
    const drafts = { ...NO_DRAFTS, names: { Task: " Job ", Requester: "Asked by" } };
    const left = await saveAll(NOW, drafts, actions);
    expect(actions.setLabel.mock.calls).toEqual([
      [{ projectId: 2, columnKey: "Task", label: "Job", rowVer: null }],
    ]);
    expect(actions.clearLabel).not.toHaveBeenCalled();
    expect(left.names).toEqual({ Requester: "Asked by" });
    expect(columnSteps(NOW, NO_DRAFTS, actions)).toEqual([]);
  });

  it("clears the project's name for the default one, but not over a name reused everywhere", async () => {
    const actions = fakeActions();
    const drafts = { ...NO_DRAFTS, names: { Requester: "Requester" } };
    await saveAll(NOW, drafts, actions);
    expect(actions.clearLabel).toHaveBeenCalledWith({
      projectId: 2,
      columnKey: "Requester",
      rowVer: 7,
    });
    const mine = { ...NOW, labels: [{ ...NOW.labels[0]!, Mine: true }] };
    await saveAll(mine, drafts, actions);
    expect(actions.setLabel).toHaveBeenCalledWith({
      projectId: 2,
      columnKey: "Requester",
      label: "Requester",
      rowVer: 7,
    });
  });

  it("saves the names of the list of every project together, as the person's own", async () => {
    const actions = fakeActions();
    const now = { ...NOW, projectId: null, everyProject: true };
    const drafts = { ...NO_DRAFTS, names: { Task: "Job" } };
    const names = [
      { columnKey: "Task", label: "Job" },
      { columnKey: "Requester", label: "Asked by" },
    ];
    expect(namesAfter(now, drafts)).toEqual(names);
    await saveAll(now, drafts, actions);
    expect(actions.saveOwnNames.mock.calls).toEqual([[{ everywhere: false, names }]]);
    expect(actions.setLabel).not.toHaveBeenCalled();
  });

  it("changes what a column holds under the version its rename gave it", async () => {
    const actions = fakeActions();
    const drafts: ColumnDrafts = {
      ...NO_DRAFTS,
      names: { "cell:1": "Vendor" },
      kinds: { 1: { kind: "choice", choices: "Yes\n\n No " } },
    };
    await saveAll({ ...NOW, columns: [column(1)] }, drafts, actions);
    expect(actions.renameColumn).toHaveBeenCalledWith({ columnId: 1, name: "Vendor", rowVer: 10 });
    expect(actions.setColumnKind).toHaveBeenCalledWith({
      columnId: 1,
      kind: "choice",
      choices: ["Yes", "No"],
      rowVer: 99,
    });
  });

  it("renames, adds and removes choices, and makes new columns", async () => {
    const actions = fakeActions();
    const list = column(1, {
      Kind: "choice",
      Options: [
        { id: 5, label: "Low", rowVer: 1 },
        { id: 6, label: "High", rowVer: 2 },
      ],
    });
    const left = await saveAll(
      { ...NOW, columns: [list] },
      {
        ...NO_DRAFTS,
        choiceNames: { 5: "Lowest", 6: "High" },
        removedChoices: [6],
        newChoices: { 1: ["Middle", " "] },
        newColumns: [{ id: 1, name: " Site ", kind: "text", choices: "" }],
      },
      actions,
    );
    expect(actions.renameChoice).toHaveBeenCalledWith({ optionId: 5, label: "Lowest", rowVer: 1 });
    expect(actions.deleteChoice).toHaveBeenCalledWith({ optionId: 6, rowVer: 2 });
    expect(actions.createChoice.mock.calls).toEqual([[{ columnId: 1, label: "Middle" }]]);
    expect(actions.createColumn).toHaveBeenCalledWith({
      projectId: 2,
      name: "Site",
      kind: "text",
      choices: undefined,
    });
    expect(left.newColumns).toEqual([]);
  });

  it("knows a name left empty", () => {
    expect(hasBlankName(NO_DRAFTS)).toBe(false);
    expect(hasBlankName({ ...NO_DRAFTS, names: { Task: "  " } })).toBe(true);
  });
});

describe("moving added columns for everyone", () => {
  it("moves one place at a time, each under the newest version", async () => {
    let server = [column(1), column(2), column(3)];
    const move = vi.fn(async (input: unknown) => {
      const { columnId, rowVer } = input as { columnId: number; rowVer: number };
      const at = server.findIndex((each) => each.ColumnId === columnId);
      expect(rowVer).toBe(server[at]!.RowVer);
      const next = [...server];
      [next[at - 1], next[at]] = [next[at]!, next[at - 1]!];
      server = next.map((each) => ({ ...each, RowVer: each.RowVer + 1 }));
      return { ok: true as const, data: server };
    });
    const result = await moveAddedColumns(server, [3, 1, 2], move);
    expect(server.map((each) => each.ColumnId)).toEqual([3, 1, 2]);
    expect(move).toHaveBeenCalledTimes(2);
    expect(result.ok && result.data.map((each) => each.RowVer)).toEqual([32, 12, 22]);
  });

  it("sends nothing when the order is as it was", async () => {
    const move = vi.fn();
    await moveAddedColumns([column(1), column(2)], [1, 2], move);
    expect(move).not.toHaveBeenCalled();
  });
});

describe("versions while the dialog is open", () => {
  const opened: ColumnsNow = { ...NOW, columns: [column(1), column(2)] };

  it("keeps the opened version of a heading someone else renamed", () => {
    const now = asOpened(opened, {
      ...opened,
      labels: [{ ColumnKey: "Requester", Label: "Raised by", RowVer: 8 }],
      columns: [column(1, { Name: "Theirs", RowVer: 11 }), column(2, { RowVer: 21 })],
    });
    expect(now.labels[0]!.RowVer).toBe(7);
    expect(now.columns.map((each) => each.RowVer)).toEqual([10, 21]);
  });

  it("names no version for a heading that had none when the dialog opened", () => {
    const now = asOpened({ ...opened, labels: [] }, opened);
    expect(now.labels[0]!.RowVer).toBeNull();
  });

  it("follows its own rename, so a retry is not refused", () => {
    const actions = fakeActions();
    const [rename] = columnSteps(opened, { ...NO_DRAFTS, names: { "cell:1": "Mine" } }, actions);
    const own = column(1, { Name: "Mine", RowVer: 12 });
    const now = asOpened(rename!.reopened!(opened), { ...opened, columns: [own] });
    expect(now.columns[0]!.RowVer).toBe(12);
  });

  it("keeps the live version after the dialog's own change of kind", () => {
    const opened = { ...NOW, columns: [column(1, { Kind: "text", RowVer: 5 })] };
    const [change] = columnSteps(
      opened,
      { ...NO_DRAFTS, kinds: { 1: { kind: "date", choices: "" } } },
      fakeActions(),
    );
    const own = column(1, { Kind: "date", RowVer: 9 });
    const now = asOpened(change!.reopened!(opened), { ...opened, columns: [own] });
    expect(now.columns[0]!.RowVer).toBe(9);
  });
});
