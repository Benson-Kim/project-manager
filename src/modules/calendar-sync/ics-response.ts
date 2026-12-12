import { takeUserSlot } from "@/lib/rate-limit";
import { isRowUnavailable } from "@/lib/row-access";
import { messages } from "@/lib/messages";
import { calendarMonth, monthGrid } from "@/modules/todo-items/calendar";
import { recordTodoCalendarAdd } from "@/modules/todo-items/repository/todo-items";
import { publicOrigin } from "./feed-origin";
import { icsCalendar } from "./ics";
import { loadTodoEvents } from "./load-todo-events";
import { feedWindow } from "./todo-events";

const status = (code: number, headers: Record<string, string> = {}) =>
  new Response(null, { status: code, headers: { "Cache-Control": "no-store", ...headers } });

/** A calendar file's response: a download, or (for a subscription) served inline. */
export function icsResponse(body: string, fileName: string, download: boolean): Response {
  return new Response(body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${fileName}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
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
  url,
  today,
  projectId,
  withoutProject = false,
  fileStem,
}: {
  userId: number;
  url: URL;
  today: string;
  projectId: number | null;
  withoutProject?: boolean;
  fileStem: string;
}): Promise<Response> {
  const slot = takeUserSlot("exports", userId);
  if (!slot.allowed) return status(429, { "Retry-After": String(slot.retryAfterSeconds) });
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
    if (todoItemId !== null && events.length === 0) return status(404);
    // The drawer stops offering "Add to calendar" until the to-do next changes.
    if (todoItemId !== null) await recordTodoCalendarAdd(todoItemId, userId);
    const fileName = todoItemId === null ? `${fileStem}-${month}.ics` : `todo-${todoItemId}.ics`;
    return icsResponse(
      icsCalendar({ name: messages.calendarSync.calendarName, events, now: new Date() }),
      fileName,
      true,
    );
  } catch (err) {
    if (isRowUnavailable(err)) return status(404);
    throw err;
  }
}
