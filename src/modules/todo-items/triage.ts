/** The alert triage panel's buckets, apart from React. */

export const TRIAGE_BUCKETS = ["missed", "upcoming", "snoozed"] as const;
export type TriageBucket = (typeof TRIAGE_BUCKETS)[number];

export interface TriageInput {
  AlertType: string;
  TodoAlertId: number | null;
  AlertDay: Date | null;
  AlertTime: string | null;
  SnoozeCount: number | null;
}

/** "YYYY-MM-DDTHH:MM" of an alert, as the wall clock it was set on (dates are held as UTC). */
export function alertAt(row: Pick<TriageInput, "AlertDay" | "AlertTime">): string | null {
  if (!row.AlertDay) return null;
  return `${row.AlertDay.toISOString().slice(0, 10)}T${(row.AlertTime ?? "00:00").slice(0, 5)}`;
}

/**
 * Where a row of usp_Todo_GetUpcomingAlerts goes, `now` being the user's wall clock
 * "YYYY-MM-DDTHH:MM…":
 *   * missed — its alert time has passed (it rang, or would have), or it is overdue with no alert;
 *   * snoozed — it was snoozed and rings again later;
 *   * upcoming — its alert is still ahead, or its due date is near.
 */
export function triageOf(row: TriageInput, now: string): TriageBucket {
  const at = alertAt(row);
  if (row.TodoAlertId !== null && at !== null) {
    if (at <= now.slice(0, 16)) return "missed";
    return (row.SnoozeCount ?? 0) > 0 ? "snoozed" : "upcoming";
  }
  return row.AlertType === "Overdue" ? "missed" : "upcoming";
}
