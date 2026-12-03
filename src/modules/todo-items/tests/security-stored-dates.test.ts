import { beforeEach, describe, expect, it, vi } from "vitest";

const getTodoItemById = vi.fn();
const listTodoSchedule = vi.fn();
vi.mock("../repository/todo-items", () => ({
  getTodoItemById: (...args: unknown[]) => getTodoItemById(...args) as Promise<unknown>,
}));
vi.mock("../repository/todo-schedule", () => ({
  listTodoSchedule: (...args: unknown[]) => listTodoSchedule(...args) as Promise<unknown>,
}));

import { assertPastDatesAreStored, assertPastSlotIsStored } from "../stored-dates";
import { updateTodoItemFormSchema } from "../schemas/todo-item-form";
import { scheduleTodoItemInput } from "../schemas/todo-schedule";

const ACTOR = 42;
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

beforeEach(() => {
  getTodoItemById.mockReset();
  listTodoSchedule.mockReset();
});

describe("a past date the browser says is already stored", () => {
  const sent = { todoItemId: 5, startDate: day("2020-01-01"), dueDate: day("2020-01-02") };

  it("is let through by the schema, which cannot see the stored row", () => {
    const parsed = updateTodoItemFormSchema.safeParse({
      projectId: "7",
      todoItem: "x",
      todoItemId: "5",
      rowVer: "3",
      startDate: "2020-01-01",
      startDateWas: "2020-01-01",
      dueDate: "2020-01-02",
      dueDateWas: "2020-01-02",
    });
    expect(parsed.success).toBe(true);
  });

  it("is refused when the stored row holds another day", async () => {
    getTodoItemById.mockResolvedValue({ StartDate: day("2030-01-01"), DueDate: day("2030-01-02") });
    await expect(assertPastDatesAreStored(sent, ACTOR)).rejects.toMatchObject({
      code: "VALIDATION",
    });
    expect(getTodoItemById).toHaveBeenCalledWith(5, ACTOR);
  });

  it("is refused when only one of the two matches the stored row", async () => {
    getTodoItemById.mockResolvedValue({ StartDate: day("2020-01-01"), DueDate: day("2030-01-02") });
    await expect(assertPastDatesAreStored(sent, ACTOR)).rejects.toMatchObject({
      code: "VALIDATION",
    });
  });

  it("is refused when the row has no date at all", async () => {
    getTodoItemById.mockResolvedValue({ StartDate: null, DueDate: null });
    await expect(assertPastDatesAreStored(sent, ACTOR)).rejects.toMatchObject({
      code: "VALIDATION",
    });
  });

  it("passes when the stored row holds exactly those days", async () => {
    getTodoItemById.mockResolvedValue({ StartDate: day("2020-01-01"), DueDate: day("2020-01-02") });
    await expect(assertPastDatesAreStored(sent, ACTOR)).resolves.toBeUndefined();
  });

  it("costs no read when no date has gone by", async () => {
    const future = { todoItemId: 5, startDate: day("2999-01-01"), dueDate: null };
    await expect(assertPastDatesAreStored(future, ACTOR)).resolves.toBeUndefined();
    expect(getTodoItemById).not.toHaveBeenCalled();
  });
});

describe("a past planner start the browser says is already booked", () => {
  const start = "2020-01-01T10:00";
  const sent = { todoItemId: 5, start };

  it("is let through by the schema, which cannot see the booking", () => {
    const parsed = scheduleTodoItemInput.safeParse({
      todoItemId: 5,
      rowVer: 3,
      start,
      end: "2020-01-01T11:00",
      startWas: start,
    });
    expect(parsed.success).toBe(true);
  });

  it("is refused when the to-do is not booked at that start", async () => {
    listTodoSchedule.mockResolvedValue([{ todoItemId: 5, start: "2020-01-01T09:00" }]);
    await expect(assertPastSlotIsStored(sent, ACTOR)).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("is refused when the to-do is not on the planner that day", async () => {
    listTodoSchedule.mockResolvedValue([{ todoItemId: 9, start }]);
    await expect(assertPastSlotIsStored(sent, ACTOR)).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("passes when the to-do is booked at exactly that start", async () => {
    listTodoSchedule.mockResolvedValue([{ todoItemId: 5, start }]);
    await expect(assertPastSlotIsStored(sent, ACTOR)).resolves.toBeUndefined();
  });

  it("costs no read when the start is still to come", async () => {
    await expect(
      assertPastSlotIsStored({ todoItemId: 5, start: "2999-01-01T10:00" }, ACTOR),
    ).resolves.toBeUndefined();
    expect(listTodoSchedule).not.toHaveBeenCalled();
  });
});
