import { messages } from "@/lib/messages";
import { icsCalendar, type IcsEvent } from "@/modules/calendar-sync/ics";
import {
  type CalendarItem,
  calendarItemKey,
  calendarItemSlot,
  calendarItemTitle,
} from "./schemas/project-calendar";

/** One dated item of a project as a calendar event: its kind in front, its status underneath. */
function itemEvent(item: CalendarItem, projectId: number): IcsEvent {
  const kind = messages.projectCalendar.kinds[item.kind];
  const slot = calendarItemSlot(item);
  return {
    uid: `${calendarItemKey(item)}-p${projectId}@project-calendar`,
    title: `${kind}: ${calendarItemTitle(item)}`,
    when: slot ? { kind: "time", ...slot } : { kind: "day", day: item.startDate },
    lastDay: item.endDate,
    category: kind,
    marksBusy: false,
    description: item.status,
    url: null,
  };
}

export function projectIcsCalendar({
  name,
  projectId,
  items,
  timeZone,
  now,
}: {
  name: string;
  projectId: number;
  items: readonly CalendarItem[];
  timeZone: string;
  now: Date;
}): string {
  return icsCalendar({
    name,
    product: "Project calendar",
    events: items.map((item) => itemEvent(item, projectId)),
    timeZone,
    now,
  });
}
