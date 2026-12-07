"use client";

import { createContext, useContext, useMemo } from "react";

/**
 * The bell, everywhere in the app. Its drawing, its colours and the rule behind them live here
 * and nowhere else, so a bell in a new view only has to ask: muted while nothing is set, the
 * brand ink once an alert is set, red once an alert has come due and has not been dealt with.
 * A bell that stands for several to-dos — the header, a day's hidden entries — takes the worst
 * of them. Classes are written out in full so Tailwind sees them; nothing builds one from a
 * string.
 */
export type BellTone = "idle" | "set" | "missed";

export function bellTone(isSet: boolean, isMissed: boolean): BellTone {
  if (isMissed) return "missed";
  return isSet ? "set" : "idle";
}

export const BELL_TONES: Record<BellTone, { ink: string; dot: string }> = {
  idle: { ink: "text-ink-muted", dot: "" },
  set: { ink: "text-accent", dot: "bg-accent" },
  missed: { ink: "text-danger", dot: "bg-danger" },
};

export function BellIcon({ filled = false, className = "size-5" }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        d="M12 3a6 6 0 0 0-6 6v3.5l-1.6 2.7a1 1 0 0 0 .86 1.5h13.48a1 1 0 0 0 .86-1.5L18 12.5V9a6 6 0 0 0-6-6Zm-2.2 15a2.3 2.3 0 0 0 4.4 0h-4.4Z"
        fill={filled ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const DueAlarms = createContext<ReadonlySet<number>>(new Set());

/**
 * The to-dos whose alert has come due, from the one poll the shell runs. Every bell reads the
 * same set, so a missed alert is red in the header, on the board and behind a "+N more" alike.
 */
export function DueAlarmsHost({
  alarms,
  children,
}: {
  alarms: readonly { todoItemId: number }[];
  children: React.ReactNode;
}) {
  const ids = useMemo(() => new Set(alarms.map((alarm) => alarm.todoItemId)), [alarms]);
  return <DueAlarms.Provider value={ids}>{children}</DueAlarms.Provider>;
}

/**
 * The tone for the to-dos a bell stands for. `alerted` is the ones with an alert set; pass
 * `missed` when the caller already knows one is due. Empty outside the shell, so a view on its
 * own still renders.
 */
export function useBellTone(alerted: readonly number[], missed = false): BellTone {
  const due = useContext(DueAlarms);
  return bellTone(alerted.length > 0 || missed, missed || alerted.some((id) => due.has(id)));
}
