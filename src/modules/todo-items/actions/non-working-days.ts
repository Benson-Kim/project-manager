"use server";

import { revalidatePath } from "next/cache";
import { action } from "@/lib/action";
import {
  createNonWorkingDays,
  deleteNonWorkingDay,
  listNonWorkingDays,
} from "../repository/non-working-days";
import {
  createNonWorkingDaysInput,
  deleteNonWorkingDayInput,
  listNonWorkingDaysInput,
} from "../schemas/non-working-day";

function revalidateCalendars() {
  revalidatePath("/");
  revalidatePath("/todo");
  revalidatePath("/projects/[id]/todos", "page");
  revalidatePath("/projects/[id]/financials/project-math", "page");
}

export const listNonWorkingDaysAction = action({
  name: "nonWorkingDays.list",
  schema: listNonWorkingDaysInput,
  permission: "todo-items:read",
  licence: "read",
  handler: (input, ctx) => listNonWorkingDays(input, ctx.session.userId),
});

export const createNonWorkingDaysAction = action({
  name: "nonWorkingDays.create",
  schema: createNonWorkingDaysInput,
  permission: "todo-items:create",
  handler: async (input, ctx) => {
    const days = await createNonWorkingDays(input, ctx.session.userId);
    revalidateCalendars();
    return days;
  },
});

export const deleteNonWorkingDayAction = action({
  name: "nonWorkingDays.delete",
  schema: deleteNonWorkingDayInput,
  permission: "todo-items:delete",
  handler: async (input, ctx) => {
    const result = await deleteNonWorkingDay(input, ctx.session.userId);
    revalidateCalendars();
    return result;
  },
});
