import { richTextToPlain } from "@/lib/rich-text/plain-text";
import { assignmentHref, type Assignment } from "./schemas/assignment";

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

/** A tag the stored title's length limit cut in half, which would otherwise show as typed. */
const CUT_TAG = /<\/?[a-z][^<>]*$/i;

/**
 * A piece of work's title as words. Only a risk's title is rich text (its description, cut to
 * length); in every other title a "<" is something the person typed.
 */
export function plainTitle({ entityName, workTitle }: Assignment): string {
  return entityName === "app.RiskIssue"
    ? richTextToPlain(workTitle.replace(CUT_TAG, "")).trim()
    : workTitle;
}

/** The most rows the read returns; a full answer may be short of work, so counts are not made. */
export const MY_WORK_LIMIT = 500;
const NEXT_PER_PROJECT = 2;

export interface ProjectWork {
  open: number;
  overdue: number;
  /** The soonest due, to open from a summary. */
  next: { id: number; title: string; href: string }[];
}

export function myWorkByProject(
  assignments: readonly Assignment[],
  today: string,
): Record<number, ProjectWork> | null {
  if (assignments.length >= MY_WORK_LIMIT) return null;
  const byProject: Record<number, ProjectWork> = {};
  for (const { group, items } of groupMyWork(assignments, today)) {
    for (const item of items) {
      if (item.projectId === null) continue;
      const work = (byProject[item.projectId] ??= { open: 0, overdue: 0, next: [] });
      work.open += 1;
      if (group === "overdue") work.overdue += 1;
      if (work.next.length < NEXT_PER_PROJECT) {
        work.next.push({
          id: item.assignmentId,
          title: plainTitle(item),
          href: assignmentHref(item),
        });
      }
    }
  }
  return byProject;
}
