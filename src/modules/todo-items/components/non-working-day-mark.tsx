import { messages } from "@/lib/messages";
import type {
  NonWorkingDay,
  NonWorkingDayIcon,
  NonWorkingDayKind,
} from "../schemas/non-working-day";

const N = messages.todoItems.nonWorkingDays;

/** The marks the client chose. They carry their own colour, so nothing here tints them. */
export const NON_WORKING_DAY_EMOJI: Record<NonWorkingDayIcon, string> = {
  sun: "☀️",
  "palm-tree": "🌴",
  tent: "⛺",
  "beach-umbrella": "🏖️",
  aeroplane: "✈️",
  suitcase: "🧳",
  thermometer: "🤒",
  books: "📚",
};

export const nonWorkingDayKindLabel = (kind: NonWorkingDayKind) => N[kind];

export const nonWorkingDayIconLabel = (icon: NonWorkingDayIcon) => N[icon];

/**
 * A day's marker: the chosen mark and what the day is. It is not a to-do, so it is text, not a
 * button — nothing opens from it.
 */
export function NonWorkingDayMark({ day }: { day: NonWorkingDay }) {
  const label = day.note ? `${N[day.kind]} — ${day.note}` : N[day.kind];
  return (
    <p
      data-testid="calendar-non-working"
      data-day={day.day}
      data-kind={day.kind}
      title={label}
      className="mt-1 flex items-center gap-1 rounded bg-surface-sunken px-1 py-0.5 text-xs text-ink-muted"
    >
      <span aria-hidden="true">{NON_WORKING_DAY_EMOJI[day.icon]}</span>
      <span className="truncate">{label}</span>
    </p>
  );
}
