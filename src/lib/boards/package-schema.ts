import { z } from "zod";

/** How many requirements one packaging call may add (Part 9). */
export const MAX_CARDS_PER_PACKAGE = 200;

export const packageRequirementsInput = z.object({
  boardId: z.number().int().positive(),
  boardColumnId: z.number().int().positive(),
  boardSprintId: z.number().int().positive().nullish(),
  requirementIds: z.array(z.number().int().positive()).min(1).max(MAX_CARDS_PER_PACKAGE),
});
export type PackageRequirementsInput = z.input<typeof packageRequirementsInput>;

/** Deliverables as cards (ADR-0052). The card dialog lists them with listDeliverableOptions, the
 *  same numbered breakdown the work breakdown shows. */
export const packageDeliverablesInput = z.object({
  boardId: z.number().int().positive(),
  boardColumnId: z.number().int().positive(),
  boardSprintId: z.number().int().positive().nullish(),
  keyDeliverableIds: z.array(z.number().int().positive()).min(1).max(MAX_CARDS_PER_PACKAGE),
});
export type PackageDeliverablesInput = z.input<typeof packageDeliverablesInput>;

/** FormData strings enter the same allow-listed contract used by the server action. */
export function boardFormSchema<T extends z.ZodType>(
  schema: T,
  defaults: Record<string, unknown> = {},
) {
  return z.preprocess((raw) => {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return raw;
    const record = raw as Record<string, unknown>;
    const values = { ...defaults, ...record };
    for (const key of [
      "projectId",
      "boardColumnId",
      "boardSprintId",
      "boardPhaseId",
      "assigneeUserId",
      "targetColumnId",
      "unfinishedToSprintId",
      "toColumnId",
      "toSprintId",
      "beforeCardId",
      "storyPoints",
      "wipLimit",
    ]) {
      if (typeof values[key] === "string")
        values[key] = values[key] === "" ? null : Number(values[key]);
    }
    for (const key of [
      "dueDate",
      "startDate",
      "endDate",
      "color",
      "title",
      "mappedDeliverableStatus",
    ]) {
      if (values[key] === "") values[key] = null;
    }
    if ("removeForeignCards" in defaults)
      values.removeForeignCards = record.removeForeignCards === "on";
    if ("syncDeliverableStatus" in defaults)
      values.syncDeliverableStatus = record.syncDeliverableStatus === "on";
    return values;
  }, schema);
}

/** An issue on a value the form does not draw (an id it was opened with) has no Field to show it. */
export function hasUnshownIssue(error: z.ZodError, drawn: (name: string) => boolean) {
  return error.issues.some((issue) => !drawn(String(issue.path[0] ?? "")));
}
