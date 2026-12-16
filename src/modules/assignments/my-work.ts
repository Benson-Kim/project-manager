import type { Assignment } from "./schemas/assignment";

export const MY_WORK_GROUPS = ["overdue", "today", "thisWeek", "later", "noDate"] as const;

export type MyWorkGroup = (typeof MY_WORK_GROUPS)[number];

const DAY_MS = 86_400_000;

const addDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** Which group a due date falls in, against the viewer's own today ("YYYY-MM-DD"). */
export function myWorkGroupOf(dueDate: string | null, today: string): MyWorkGroup {
  if (dueDate === null) return "noDate";
  if (dueDate < today) return "overdue";
  if (dueDate === today) return "today";
  if (dueDate <= addDays(today, 7)) return "thisWeek";
  return "later";
}

const byDueThenName = (a: Assignment, b: Assignment) =>
  (a.dueDate ?? "").localeCompare(b.dueDate ?? "") ||
  (a.projectName ?? "").localeCompare(b.projectName ?? "") ||
  a.workTitle.localeCompare(b.workTitle) ||
  a.assignmentId - b.assignmentId;

/**
 * The person's work by when it is due: overdue first, then today, the next seven days, later,
 * and work with no date last. Groups with nothing in them are left out; inside a group the
 * earliest date leads, then the project and the title, so a repaint never reshuffles a list.
 */
export function groupMyWork(
  assignments: readonly Assignment[],
  today: string,
): { group: MyWorkGroup; items: Assignment[] }[] {
  const groups = new Map<MyWorkGroup, Assignment[]>();
  for (const assignment of assignments) {
    const group = myWorkGroupOf(assignment.dueDate, today);
    const list = groups.get(group);
    if (list) list.push(assignment);
    else groups.set(group, [assignment]);
  }
  return MY_WORK_GROUPS.flatMap((group) => {
    const items = groups.get(group);
    return items ? [{ group, items: items.sort(byDueThenName) }] : [];
  });
}
