import { failedDownload, refuseBusyDownload, refuseDownload } from "@/lib/download-refusal";
import { fileReply } from "@/lib/http-replies";
import { takeUserSlot } from "@/lib/rate-limit";
import { messages } from "@/lib/messages";
import { calendarMonth, monthGrid } from "@/modules/todo-items/calendar";
import { recordTodoCalendarAdd } from "@/modules/todo-items/repository/todo-items";
import { publicOrigin } from "./feed-origin";
import { ICS_CONTENT_TYPE, icsCalendar } from "./ics";
import { loadTodoEvents } from "./load-todo-events";
import { feedWindow } from "./todo-events";
import { personTimeZone } from "./two-way/person-time-zone";

/** A calendar file to download. */
export function icsResponse(body: string, fileName: string): Response {
  return fileReply(body, {
    contentType: ICS_CONTENT_TYPE,
    disposition: `attachment; filename="${fileName}"`,
  });
}

const positiveId = (value: string | null) =>
  value !== null && /^[1-9]\d{0,9}$/.test(value) ? Number(value) : null;

/**
 * GET …/export/ics (ADR-0086 §2.1): `?id=` one to-do, every occurrence from two weeks back to 90 days
 * ahead ("Add to calendar"); otherwise the calendar's `?month=` (the visible grid). The calendar
 * proc applies the to-do access rule. Shares the per-person export window (429).
 */
export async function todoIcsResponse({
  userId,
  request,
  today,
  projectId,
  withoutProject = false,
  fileStem,
}: {
  userId: number;
  request: Request;
  today: string;
  projectId: number | null;
  withoutProject?: boolean;
  fileStem: string;
}): Promise<Response> {
  const slot = takeUserSlot("exports", userId);
  if (!slot.allowed) return refuseBusyDownload(request, slot);
  const url = new URL(request.url);
  const todoItemId = positiveId(url.searchParams.get("id"));
  const month = calendarMonth(url.searchParams.get("month") ?? undefined, today);
  const window = todoItemId === null ? monthGrid(month).window : feedWindow(today);
  try {
    const events = await loadTodoEvents({
      actorUserId: userId,
      projectId,
      withoutProject,
      todoItemId,
      window,
      today,
      origin: publicOrigin(),
    });
    if (todoItemId !== null && events.length === 0) return refuseDownload(request, 404);
    // The drawer stops offering "Add to calendar" until the to-do next changes.
    if (todoItemId !== null) await recordTodoCalendarAdd(todoItemId, userId);
    const fileName = todoItemId === null ? `${fileStem}-${month}.ics` : `todo-${todoItemId}.ics`;
    return icsResponse(
      icsCalendar({
        name: messages.calendarSync.calendarName,
        product: "To-dos",
        events,
        timeZone: await personTimeZone(),
        now: new Date(),
      }),
      fileName,
    );
  } catch (err) {
    return failedDownload(request, "todos.ics", err);
  }
}
