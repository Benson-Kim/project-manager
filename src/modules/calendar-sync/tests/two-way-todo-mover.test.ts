import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/errors";
import { getTodoItemById, updateTodoItem } from "@/modules/todo-items/repository/todo-items";
import {
  listTodoCalendar,
  setTodoOccurrence,
} from "@/modules/todo-items/repository/todo-recurrence";
import {
  scheduleTodoItem,
  unscheduleTodoItem,
} from "@/modules/todo-items/repository/todo-schedule";
import type { IcsEvent, IcsWhen } from "../ics";
import { createTodoMover } from "../two-way/todo-mover";

vi.mock("@/modules/todo-items/repository/todo-items", () => ({
  getTodoItemById: vi.fn(),
  updateTodoItem: vi.fn(),
}));
vi.mock("@/modules/todo-items/repository/todo-recurrence", () => ({
  listTodoCalendar: vi.fn(),
  setTodoOccurrence: vi.fn(),
}));
vi.mock("@/modules/todo-items/repository/todo-schedule", () => ({
  scheduleTodoItem: vi.fn(),
  unscheduleTodoItem: vi.fn(),
}));
vi.mock("@/modules/todo-items/schemas/todo-item-form", () => ({
  todoItemFormValues: (row: { start: string; due: string }) => ({
    startDate: row.start,
    dueDate: row.due,
  }),
  updateTodoItemFormSchema: { parse: (value: unknown) => value },
}));

const event = (uid: string, when: IcsWhen): IcsEvent => ({
  uid,
  title: "Call",
  when,
  description: null,
  url: null,
});
const wanted = [
  event("todo-6@modulus", { kind: "time", start: "2026-12-14T09:00", end: "2026-12-14T10:00" }),
  event("todo-5@modulus", { kind: "day", day: "2026-12-20" }),
  event("todo-7-20261215090000@modulus", {
    kind: "time",
    start: "2026-12-15T09:00",
    end: "2026-12-15T10:00",
  }),
  event("todo-8-20261215000000@modulus", { kind: "day", day: "2026-12-15" }),
  event("todo-10-20261215090000@modulus", {
    kind: "time",
    start: "2026-12-15T09:00",
    end: "2026-12-15T09:30",
  }),
  event("todo-10-20261215100000@modulus", {
    kind: "time",
    start: "2026-12-15T10:00",
    end: "2026-12-15T10:30",
  }),
];
const mover = createTodoMover({
  actorUserId: 3,
  timeZone: "Africa/Nairobi",
  wanted,
  now: new Date("2026-12-11T09:00:00Z"),
});
const oneOff = (fields: { start?: string; due?: string }) =>
  vi.mocked(getTodoItemById).mockResolvedValue({
    RowVer: "AAAAAAAAB9E=",
    start: fields.start ?? "",
    due: fields.due ?? "",
  } as never);
const stored = (rows: object[]) =>
  vi.mocked(listTodoCalendar).mockResolvedValue({ todos: [], occurrences: rows } as never);
const timed: IcsWhen = { kind: "time", start: "2026-12-16T10:00", end: "2026-12-16T11:00" };

beforeEach(() => vi.clearAllMocks());

describe("createTodoMover", () => {
  it("moves a one-off's planner slot, with the person's own clock for the past check", async () => {
    oneOff({});
    await expect(mover.move({ todoItemId: 5, occursAt: null }, timed)).resolves.toBe(true);
    expect(scheduleTodoItem).toHaveBeenCalledWith(
      {
        todoItemId: 5,
        start: "2026-12-16T10:00",
        end: "2026-12-16T11:00",
        rowVer: "AAAAAAAAB9E=",
        localNow: "2026-12-11T12:00:00",
      },
      3,
    );
  });

  it("moves a due date and the start date by the same days", async () => {
    oneOff({ start: "2026-12-18", due: "2026-12-20" });
    const day: IcsWhen = { kind: "day", day: "2026-12-22" };
    await expect(mover.move({ todoItemId: 5, occursAt: null }, day)).resolves.toBe(true);
    expect(updateTodoItem).toHaveBeenCalledWith(
      expect.objectContaining({ startDate: "2026-12-20", dueDate: "2026-12-22" }),
      3,
    );
  });

  it("keeps a planned to-do when its event became all-day", async () => {
    oneOff({ due: "2026-12-14" });
    const day: IcsWhen = { kind: "day", day: "2026-12-22" };
    await expect(mover.move({ todoItemId: 6, occursAt: null }, day)).resolves.toBe(false);
    expect(updateTodoItem).not.toHaveBeenCalled();
  });

  it("answers false to a refusal and rethrows an outage", async () => {
    oneOff({});
    vi.mocked(scheduleTodoItem).mockRejectedValueOnce(new AppError("CONFLICT", "changed"));
    await expect(mover.move({ todoItemId: 5, occursAt: null }, timed)).resolves.toBe(false);
    vi.mocked(scheduleTodoItem).mockRejectedValueOnce(new AppError("INTERNAL", "down"));
    await expect(mover.move({ todoItemId: 5, occursAt: null }, timed)).rejects.toThrow("down");
  });

  it("moves one timed occurrence and keeps its status", async () => {
    const row = {
      todoItemId: 7,
      occursAt: "2026-12-15T09:00:00",
      status: "Started",
      movedTo: null,
    };
    stored([{ ...row, rowVer: "AAAAAAAAB9F=" }]);
    await expect(
      mover.move({ todoItemId: 7, occursAt: "2026-12-15T09:00:00" }, timed),
    ).resolves.toBe(true);
    expect(setTodoOccurrence).toHaveBeenCalledWith(
      { ...row, movedTo: "2026-12-16T10:00:00", isSkipped: false, rowVer: "AAAAAAAAB9F=" },
      3,
    );
  });

  it("moves an all-day occurrence to another day at its own time of day", async () => {
    stored([]);
    const day: IcsWhen = { kind: "day", day: "2026-12-17" };
    const key = { todoItemId: 8, occursAt: "2026-12-15T00:00:00" };
    await expect(mover.move(key, day)).resolves.toBe(true);
    expect(setTodoOccurrence).toHaveBeenCalledWith(
      expect.objectContaining({ movedTo: "2026-12-17T00:00:00", status: null, rowVer: null }),
      3,
    );
  });

  it("takes a one-off off the planner, and puts back what it cannot take off", async () => {
    oneOff({});
    await expect(mover.unplace({ todoItemId: 6, occursAt: null })).resolves.toBe(true);
    expect(unscheduleTodoItem).toHaveBeenCalledWith({ todoItemId: 6, rowVer: "AAAAAAAAB9E=" }, 3);
    vi.clearAllMocks();
    await expect(mover.unplace({ todoItemId: 5, occursAt: null })).resolves.toBe(false);
    expect(getTodoItemById).not.toHaveBeenCalled();
  });

  it("brings a moved occurrence back and puts back one never moved", async () => {
    stored([]);
    await expect(mover.unplace({ todoItemId: 7, occursAt: "2026-12-15T09:00:00" })).resolves.toBe(
      false,
    );
    const row = {
      todoItemId: 7,
      occursAt: "2026-12-15T09:00:00",
      status: null,
      rowVer: "AAAAAAAAB9F=",
    };
    stored([{ ...row, movedTo: "2026-12-16T10:00:00" }]);
    await expect(mover.unplace({ todoItemId: 7, occursAt: "2026-12-15T09:00:00" })).resolves.toBe(
      true,
    );
    expect(setTodoOccurrence).toHaveBeenCalledWith({ ...row, movedTo: null, isSkipped: false }, 3);
    await expect(mover.unplace({ todoItemId: 9, occursAt: "2026-12-15T09:00:00" })).resolves.toBe(
      false,
    );
  });

  it("moves the one occurrence asked for when a to-do repeats within a day", async () => {
    const row = { todoItemId: 10, occursAt: "2026-12-15T10:00:00", status: null, movedTo: null };
    stored([
      { ...row, occursAt: "2026-12-15T09:00:00", rowVer: "AAAAAAAAB9G=" },
      { ...row, rowVer: "AAAAAAAAB9H=" },
    ]);
    const key = { todoItemId: 10, occursAt: "2026-12-15T10:00:00" };
    await expect(mover.move(key, timed)).resolves.toBe(true);
    expect(setTodoOccurrence).toHaveBeenCalledWith(
      { ...row, movedTo: "2026-12-16T10:00:00", isSkipped: false, rowVer: "AAAAAAAAB9H=" },
      3,
    );
  });
});
