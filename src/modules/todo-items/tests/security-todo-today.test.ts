import { beforeEach, describe, expect, it, vi } from "vitest";

const execProc = vi.fn();
const execProcSets = vi.fn();
vi.mock("@/lib/db", () => ({
  execProc: (...args: unknown[]) => execProc(...args) as Promise<unknown[]>,
  execProcSets: (...args: unknown[]) => execProcSets(...args) as Promise<unknown[][]>,
}));

import "@/lib/rich-text/sanitize";
import { createTodoItem, listTodoItems, updateTodoItem } from "../repository/todo-items";
import { loadTodoCalendar } from "../queries/load-todo-calendar";
import { loadTodoPlanner } from "../queries/load-todo-planner";
import { createTodoItemInput, updateTodoItemInput } from "../schemas/todo-item";
import { todoItemFormSchema, updateTodoItemFormSchema } from "../schemas/todo-item-form";
import {
  createPlannerEntryInput,
  scheduleTodoItemInput,
  unscheduleTodoItemInput,
} from "../schemas/todo-schedule";

const ACTOR = 42;
const TODAY = "2026-12-01";

type Call = [string, Record<string, unknown>];

function allProcCalls(): Call[] {
  return [...execProc.mock.calls, ...execProcSets.mock.calls] as Call[];
}

beforeEach(() => {
  execProc.mockReset().mockResolvedValue([]);
  execProcSets.mockReset().mockResolvedValue([[], []]);
});

describe("the loaders that take the viewer's day", () => {
  it("hand every stored procedure the actor and bound primitives only", async () => {
    await loadTodoCalendar({ month: undefined, projectId: 7 }, ACTOR, TODAY);
    await loadTodoPlanner({ days: undefined, projectId: 7, search: "x" }, ACTOR, TODAY);
    const calls = allProcCalls();
    expect(calls.length).toBeGreaterThan(0);
    for (const [proc, params] of calls) {
      expect(proc).toMatch(/^usp_/);
      expect(params.ActorUserId, proc).toBe(ACTOR);
      expect(
        Object.keys(params).map((k) => k.toLowerCase()),
        proc,
      ).not.toContain("today");
      for (const value of Object.values(params)) {
        expect(["string", "number", "boolean", "object"], proc).toContain(typeof value);
        if (typeof value === "object" && value !== null) expect(value).toBeInstanceOf(Date);
      }
    }
  });

  it("never lets a day that is not a day reach a procedure", async () => {
    for (const hostile of ["'; DROP TABLE app.TodoItem;--", "", "garbage", "9999-99-99"]) {
      execProc.mockClear();
      execProcSets.mockClear();
      await loadTodoCalendar({ month: undefined, projectId: null }, ACTOR, hostile).catch(
        () => undefined,
      );
      await loadTodoPlanner({ days: undefined, projectId: null }, ACTOR, hostile).catch(
        () => undefined,
      );
      for (const [, params] of allProcCalls()) {
        for (const value of Object.values(params)) {
          if (typeof value === "string") expect(value).not.toMatch(/DROP|garbage/);
        }
      }
    }
  });

  it("falls back to the viewer's day for a `?days=` that is not a real day", async () => {
    for (const hostile of [
      "' OR 1=1--",
      "2026-02-30",
      "2026-12-01T00:00",
      "../..",
      "20261201",
      "2026-1-1",
    ]) {
      const data = await loadTodoPlanner({ days: hostile, projectId: null }, ACTOR, TODAY);
      expect(data.window.from, hostile).toBe(TODAY);
    }
  });

  it("falls back to the viewer's month for a `?month=` that is not a real month", async () => {
    for (const hostile of ["2026-13", "2026-00", "abcd-ef", "2026-1", "' OR 1=1", "0000-01"]) {
      const data = await loadTodoCalendar({ month: hostile, projectId: null }, ACTOR, TODAY);
      expect(data.month, hostile).toBe("2026-12");
    }
  });

  it("still renders at the edges of what `?month=` and `?days=` accept", async () => {
    await expect(
      loadTodoCalendar({ month: "9999-11", projectId: null }, ACTOR, TODAY),
    ).resolves.toBeTruthy();
    await expect(
      loadTodoCalendar({ month: "0001-01", projectId: null }, ACTOR, TODAY),
    ).resolves.toBeTruthy();
    await expect(
      loadTodoCalendar({ month: "2036-07", projectId: null }, ACTOR, TODAY),
    ).resolves.toBeTruthy();
    await expect(
      loadTodoPlanner({ days: "0000-01-01", projectId: null }, ACTOR, TODAY),
    ).resolves.toBeTruthy();
  });

  it("does not turn `?days=9999-12-31` into an error page", async () => {
    await expect(
      loadTodoPlanner({ days: "9999-12-31", projectId: null }, ACTOR, TODAY),
    ).resolves.toBeTruthy();
  });

  it("reads a list with no viewer's day as the server's UTC day, and a given day as given", async () => {
    execProc.mockResolvedValue([]);
    await expect(listTodoItems({ page: 1 } as never, ACTOR)).resolves.toEqual([]);
    await expect(
      listTodoItems({ page: 1 } as never, ACTOR, null, 25, { today: TODAY }),
    ).resolves.toEqual([]);
    const [, params] = execProc.mock.calls[0] as Call;
    expect(params.ActorUserId).toBe(ACTOR);
    expect(Object.keys(params).map((k) => k.toLowerCase())).not.toContain("today");
  });
});

describe("a to-do written with fields it should not control", () => {
  const smuggled = {
    ActorUserId: 1,
    actorUserId: 1,
    CreatedBy: 1,
    createdBy: 1,
    userId: 1,
    IsDeleted: 1,
    SortKey: 0,
    sortKey: 0,
    TodoItemId: 5,
    ScheduledStart: "2026-12-02T10:00",
    RecipientUserId: 1,
  };

  it("is stripped by the create form, so only the listed fields reach the procedure", async () => {
    const parsed = todoItemFormSchema.parse({
      projectId: "7",
      todoItem: "Write report",
      ...smuggled,
    });
    expect(Object.keys(parsed).sort()).toEqual(
      [
        "assignee",
        "assigneePersonId",
        "autoShiftOnSlip",
        "dailyActivityId",
        "dueDate",
        "effortHours",
        "notes",
        "predecessorTodoItemId",
        "priority",
        "projectId",
        "projectOrActivity",
        "startDate",
        "status",
        "todoItem",
        "todoType",
      ].sort(),
    );
    execProc.mockResolvedValue([]);
    await createTodoItem(parsed as never, ACTOR).catch(() => undefined);
    const [proc, params] = execProc.mock.calls[0] as Call;
    expect(proc).toBe("usp_TodoItem_Create");
    expect(params.ActorUserId).toBe(ACTOR);
    expect(Object.keys(params).sort()).toEqual(
      [
        "ActorUserId",
        "Assignee",
        "AssigneePersonId",
        "AutoShiftOnSlip",
        "DailyActivityId",
        "DueDate",
        "EffortHours",
        "Notes",
        "PredecessorTodoItemId",
        "Priority",
        "ProjectId",
        "ProjectOrActivity",
        "StartDate",
        "Status",
        "TodoItem",
        "TodoType",
      ].sort(),
    );
  });

  it("is stripped by the repository's own input schemas as well", () => {
    expect(createTodoItemInput.parse({ todoItem: "x", ...smuggled })).not.toHaveProperty(
      "ActorUserId",
    );
    expect(
      updateTodoItemInput.parse({ todoItem: "x", todoItemId: 1, rowVer: 1, ...smuggled }),
    ).not.toHaveProperty("userId");
  });

  it("cannot name another actor through an update", async () => {
    execProc.mockResolvedValue([]);
    await updateTodoItem(
      { todoItemId: 5, rowVer: 1, todoItem: "x", ActorUserId: 1 } as never,
      ACTOR,
    ).catch(() => undefined);
    const [proc, params] = execProc.mock.calls[0] as Call;
    expect(proc).toBe("usp_TodoItem_Update");
    expect(params.ActorUserId).toBe(ACTOR);
  });

  it("is refused outright by the planner inputs", () => {
    const slot = { start: "2026-12-02T10:00", end: "2026-12-02T11:00" };
    expect(
      scheduleTodoItemInput.safeParse({ todoItemId: 1, rowVer: 1, ...slot, ActorUserId: 1 })
        .success,
    ).toBe(false);
    expect(
      scheduleTodoItemInput.safeParse({ todoItemId: 1, rowVer: 1, ...slot, CreatedBy: 1 }).success,
    ).toBe(false);
    expect(createPlannerEntryInput.safeParse({ title: "x", ...slot, userId: 1 }).success).toBe(
      false,
    );
    expect(
      unscheduleTodoItemInput.safeParse({ todoItemId: 1, rowVer: 1, ActorUserId: 1 }).success,
    ).toBe(false);
  });

  it("is not given an identity field by any to-do input schema", () => {
    const shapes = [
      todoItemFormSchema,
      updateTodoItemFormSchema,
      createTodoItemInput,
      updateTodoItemInput,
    ];
    for (const schema of shapes) {
      const keys = Object.keys((schema as unknown as { shape?: object }).shape ?? {}).map((k) =>
        k.toLowerCase(),
      );
      for (const forbidden of [
        "actoruserid",
        "userid",
        "createdby",
        "isdeleted",
        "sortkey",
        "recipientuserid",
      ]) {
        expect(keys).not.toContain(forbidden);
      }
    }
  });
});

describe("a date a user types", () => {
  const base = { projectId: "7", todoItem: "x" };

  it("is accepted only as YYYY-MM-DD, so the server's own time zone cannot move it", () => {
    for (const odd of [
      "2099/03/05",
      "Mar 5 2099 10:00 PST",
      "5 March 2099",
      "2099-03-05T23:30:00+14:00",
    ]) {
      expect(todoItemFormSchema.safeParse({ ...base, startDate: odd }).success, odd).toBe(false);
    }
    expect(todoItemFormSchema.safeParse({ ...base, startDate: "2099-03-05" }).success).toBe(true);
  });

  it("must fit the DATE the database stores", () => {
    for (const odd of ["+275760-09-13", "10000-01-01", "0000-01-01", "-000001-01-01"]) {
      expect(todoItemFormSchema.safeParse({ ...base, dueDate: odd }).success, odd).toBe(false);
    }
  });
});

describe("the not-past rule", () => {
  const dateFields = { projectId: "7", todoItem: "x" };

  it("refuses a past date on create even when the viewer's zone is the furthest behind", () => {
    const localNow = `${TODAY}T00:00:00`;
    const result = todoItemFormSchema.safeParse({
      ...dateFields,
      startDate: "2020-01-01",
      localNow,
    });
    expect(result.success).toBe(false);
  });

  it("ignores a clock more than 14 hours from the server's", () => {
    const farBehind = new Date(Date.now() - 20 * 3_600_000).toISOString().slice(0, 19);
    const yesterday = new Date(Date.now() - 36 * 3_600_000).toISOString().slice(0, 10);
    expect(
      todoItemFormSchema.safeParse({ ...dateFields, startDate: yesterday, localNow: farBehind })
        .success,
    ).toBe(false);
  });
});
