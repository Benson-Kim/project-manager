"use client";

import { BELL_TONES, BellIcon, useBellTone } from "@/components/ui/alert-bell";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { formatDate } from "@/lib/format";
import { app as appMessages } from "@/lib/messages/common";
import { todoItems as todoItemsMessages } from "@/lib/messages/todos";

const C = todoItemsMessages.calendar;

/**
 * The bell a to-do carries in the list and on the board once an alert is set on it: the shared
 * bell and colour rule (brand ink when set, red once due and not dealt with), as on the calendar
 * and in the header. Opens the to-do on its Reminder tab. Nothing when no alert is waiting.
 */
export function TodoAlertBell({
  todoItemId,
  title,
  alertDay,
}: {
  todoItemId: number;
  title: string | null;
  /** The day of the reader's alert still waiting on the to-do (the list proc's AlertDay). */
  alertDay: Date | null;
}) {
  const { update } = useListUrlState();
  const tone = useBellTone(alertDay ? [todoItemId] : []);
  if (!alertDay) return null;
  const day = formatDate(alertDay);
  const label = (tone === "missed" ? C.alertMissed : C.alertSet)(
    title ?? appMessages.untitled,
    day,
  );
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-testid="todo-alert-bell"
      data-tone={tone}
      onClick={(event) => {
        // A list row and a board card open on a click too; the bell opens the Reminder tab.
        event.stopPropagation();
        update({ id: String(todoItemId), alert: day });
      }}
      onPointerDown={(event) => event.stopPropagation()}
      className={`inline-flex size-6 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-hover ${BELL_TONES[tone].ink}`}
    >
      <BellIcon filled className="size-3.5" />
    </button>
  );
}
