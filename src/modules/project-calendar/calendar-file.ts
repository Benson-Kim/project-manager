import { messages } from "@/lib/messages";
import { getProjectById } from "@/modules/projects/repository/projects";
import { addDays } from "@/modules/todo-items/planner";
import { buildIcsCalendar } from "./ics";
import { listProjectCalendar } from "./repository/project-calendar";

/** What a calendar file or feed covers: the last quarter and the year ahead. */
export const FEED_DAYS_BEFORE = 90;
export const FEED_DAYS_AFTER = 365;

export function feedWindow(today: string): { from: string; to: string } {
  return { from: addDays(today, -FEED_DAYS_BEFORE), to: addDays(today, FEED_DAYS_AFTER) };
}

/**
 * One project's calendar as iCalendar text, read as `actorUserId` (every access rule applies in
 * the procs). `sharedOnly` leaves out every Internal item and every absence. `now` is passed in.
 */
export async function projectCalendarFile(options: {
  projectId: number;
  actorUserId: number;
  sharedOnly: boolean;
  now: Date;
}): Promise<string> {
  const { projectId, actorUserId, sharedOnly, now } = options;
  const window = feedWindow(now.toISOString().slice(0, 10));
  const [items, name] = await Promise.all([
    listProjectCalendar({ projectId, ...window }, actorUserId, { sharedOnly }),
    getProjectById(projectId, actorUserId)
      .then((project) => project.ProjectName)
      .catch(() => messages.projectCalendar.heading),
  ]);
  return buildIcsCalendar({ name, projectId, items, now });
}

export const CALENDAR_CONTENT_TYPE = "text/calendar; charset=utf-8";
