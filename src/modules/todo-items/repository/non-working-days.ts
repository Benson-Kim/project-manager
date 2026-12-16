import { cache } from "react";
import { execProc } from "@/lib/db";
import {
  createNonWorkingDaysInput,
  deleteNonWorkingDayInput,
  listNonWorkingDaysInput,
  nonWorkingDayRowSchema,
  type CreateNonWorkingDaysInput,
  type DeleteNonWorkingDayInput,
  type ListNonWorkingDaysInput,
  type NonWorkingDay,
} from "../schemas/non-working-day";

/**
 * Vacation days, days off and statutory holidays — stored procedures only. The procs hold the
 * access rule: a statutory holiday is app-wide and Admin only, a personal day is its owner's.
 */

const listNonWorkingDaysCached = cache(
  async (from: string, to: string, actorUserId: number): Promise<NonWorkingDay[]> => {
    const rows = await execProc("usp_NonWorkingDay_List", {
      ActorUserId: actorUserId,
      From: from,
      To: to,
    });
    return rows.map((row) => nonWorkingDayRowSchema.parse(row));
  },
);

/** The window's non-working days: every statutory holiday, plus the actor's own days. */
export async function listNonWorkingDays(
  input: ListNonWorkingDaysInput,
  actorUserId: number,
): Promise<NonWorkingDay[]> {
  const { from, to } = listNonWorkingDaysInput.parse(input);
  return listNonWorkingDaysCached(from, to, actorUserId);
}

/** Marks the picked days; a day already marked in the same scope is left as it is. */
export async function createNonWorkingDays(
  input: CreateNonWorkingDaysInput,
  actorUserId: number,
): Promise<NonWorkingDay[]> {
  const { kind, icon, note, dates, personId } = createNonWorkingDaysInput.parse(input);
  const rows = await execProc("usp_NonWorkingDay_Create", {
    DayKind: kind,
    Icon: icon,
    Note: note,
    Dates: JSON.stringify(dates),
    PersonId: personId ?? null,
    ActorUserId: actorUserId,
  });
  return rows.map((row) => nonWorkingDayRowSchema.parse(row));
}

export async function deleteNonWorkingDay(
  input: DeleteNonWorkingDayInput,
  actorUserId: number,
): Promise<{ nonWorkingDayId: number }> {
  const { nonWorkingDayId, rowVer } = deleteNonWorkingDayInput.parse(input);
  await execProc("usp_NonWorkingDay_Delete", {
    NonWorkingDayId: nonWorkingDayId,
    RowVer: rowVer,
    ActorUserId: actorUserId,
  });
  return { nonWorkingDayId };
}
