import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@/lib/rich-text/sanitize";
import type { FormValues } from "@/components/ui/data-view/datasheet";

vi.mock("@/lib/auth/provider", () => ({ auth: {} }));

const execProc = vi.fn();
vi.mock("@/lib/db", () => ({
  execProc: (...args: unknown[]) => execProc(...args) as Promise<unknown[]>,
}));

const update = vi.fn();
vi.mock("../actions", () => ({
  createTodoItemAction: vi.fn(),
  deleteTodoItemAction: vi.fn(),
  reorderTodoItemAction: vi.fn(),
  updateTodoItemAction: (input: FormValues) => update(input) as Promise<unknown>,
}));

import { buildColumns, saveTodoCell } from "../components/todo-view";
import { updateTodoItem } from "../repository/todo-items";
import {
  todoItemListRowSchema,
  todoItemRowSchema,
  type TodoItemListRow,
} from "../schemas/todo-item";
import { TODO_ASSIGNEE, updateTodoItemFormSchema } from "../schemas/todo-item-form";

/** A row as usp_TodoItem_List returns it: assigned to Jane Doe from the directory, no typed name. */
function dbRow(overrides: Record<string, unknown> = {}) {
  return {
    TodoItemId: 21,
    ProjectId: 2,
    DailyActivityId: null,
    ProjectOrActivity: "Project",
    TodoItem: "Call the vendor",
    StartDate: null,
    DueDate: null,
    Assignee: null,
    AssigneePersonId: 7,
    AssigneePersonName: "Jane Doe",
    Priority: null,
    Status: "Not Started",
    Notes: null,
    SortKey: 21,
    CreatedAtUtc: new Date("2026-01-01T00:00:00Z"),
    UpdatedAtUtc: null,
    RowVer: "9",
    ProjectName: "Depot",
    Repeats: false,
    ScheduledStart: null,
    ScheduledEnd: null,
    TotalCount: 1,
    ActorAccess: "Manager",
    CustomCellsJson: null,
    ...overrides,
  };
}

const listItem = (overrides: Record<string, unknown> = {}): TodoItemListRow => ({
  ...todoItemListRowSchema.parse(dbRow(overrides)),
  Next: null,
});
const typedOnly = { Assignee: "Site foreman", AssigneePersonId: null, AssigneePersonName: null };

const assigneeColumn = buildColumns([], false, undefined, 3).find(
  (column) => column.key === "Assignee",
)!;

/** What the repository hands usp_TodoItem_Update for the payload a cell edit sent. */
async function procPair(payload: FormValues) {
  execProc.mockResolvedValueOnce([dbRow()]);
  await updateTodoItem(updateTodoItemFormSchema.parse(payload), 1);
  const params = execProc.mock.calls.at(-1)![1] as Record<string, unknown>;
  return { Assignee: params.Assignee, AssigneePersonId: params.AssigneePersonId };
}

const sent = () => update.mock.calls.at(-1)![0] as FormValues;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 5, 1, 9, 30));
  execProc.mockReset();
  update.mockReset();
  update.mockImplementation(() =>
    Promise.resolve({ ok: true, data: todoItemRowSchema.parse(dbRow()) }),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

describe("to-do assignee: the linked person's name", () => {
  it("the row schemas keep the name the procs return", () => {
    expect(todoItemRowSchema.parse(dbRow()).AssigneePersonName).toBe("Jane Doe");
    expect(listItem().AssigneePersonName).toBe("Jane Doe");
  });

  it("the Assignee cell shows the linked person, and a typed name when there is no link", () => {
    expect(assigneeColumn.render(listItem())).toBe("Jane Doe");
    expect(assigneeColumn.edit!.value(listItem())).toBe("Jane Doe");
    expect(assigneeColumn.render(listItem(typedOnly))).toBe("Site foreman");
    expect(
      TODO_ASSIGNEE.label(listItem({ AssigneePersonId: null, AssigneePersonName: null })),
    ).toBeNull();
  });
});

describe("to-do assignee: list cell edits keep the link unless the assignee is changed", () => {
  it("editing another cell keeps the person link", async () => {
    await saveTodoCell(listItem(), "status", "In Progress");
    expect(sent()).toMatchObject({ status: "In Progress", assignee: "", assigneePersonId: "7" });
    expect(await procPair(sent())).toEqual({ Assignee: null, AssigneePersonId: 7 });
  });

  it("leaving the Assignee cell with the shown name sends the link, not the name", async () => {
    await saveTodoCell(listItem(), "assignee", "Jane Doe");
    expect(await procPair(sent())).toEqual({ Assignee: null, AssigneePersonId: 7 });
  });

  it("typing a different name replaces the link", async () => {
    await saveTodoCell(listItem(), "assignee", "Contractor");
    expect(await procPair(sent())).toEqual({ Assignee: "Contractor", AssigneePersonId: null });
  });

  it("clearing the cell clears both", async () => {
    await saveTodoCell(listItem(), "assignee", "");
    expect(await procPair(sent())).toEqual({ Assignee: null, AssigneePersonId: null });
  });

  it("every cell edit still carries the user's wall clock", async () => {
    await saveTodoCell(listItem(), "assignee", "Contractor");
    expect(sent().localNow).toBe("2026-06-01T09:30:00");
  });
});
