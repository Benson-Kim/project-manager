"use client";

import { segmentClass, segmentTrayClass } from "@/components/ui/segmented";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { todoItems as todoItemsMessages } from "@/lib/messages/todos";

const P = todoItemsMessages.planner;

export type CalendarMode = "month" | "planner";

/** `day`, "YYYY-MM-DD", is where the other view opens: its month, or the planner's first day. */
export function CalendarModeSwitch({ mode, day }: { mode: CalendarMode; day: string }) {
  const { update } = useListUrlState({ keepScroll: true });
  const option = (value: CalendarMode, label: string) => (
    <button
      type="button"
      aria-pressed={mode === value}
      data-testid={`calendar-mode-${value}`}
      onClick={() => {
        if (mode === value) return;
        update(
          value === "planner"
            ? { view: "planner", month: null, days: day }
            : { view: "calendar", days: null, month: day.slice(0, 7) },
        );
      }}
      className={segmentClass(mode === value)}
    >
      {label}
    </button>
  );
  return (
    <div role="group" className={segmentTrayClass}>
      {option("month", P.month)}
      {option("planner", P.name)}
    </div>
  );
}
