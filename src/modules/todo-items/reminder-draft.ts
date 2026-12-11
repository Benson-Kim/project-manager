/** The Reminder tab's lead-time and snooze-chip arithmetic, kept apart from React. */

export const LEAD_UNITS = ["minutes", "hours", "days", "weeks"] as const;
export type LeadUnit = (typeof LEAD_UNITS)[number];

const MINUTES: Record<LeadUnit, number> = { minutes: 1, hours: 60, days: 1440, weeks: 10080 };

/**
 * A to-do is due on a day, not at a time, so "before due" counts back from 09:00 on the due day.
 * Wall clock held as UTC, so summer time and the user's offset never move it.
 */
export const DUE_TIME = "09:00";

/** When a reminder `value` `unit`s before the due day fires: { day: "YYYY-MM-DD", time: "HH:MM" }. */
export function reminderAt(
  dueDay: string,
  value: number,
  unit: LeadUnit,
): { day: string; time: string } {
  const due = Date.parse(`${dueDay || new Date().toISOString().slice(0, 10)}T${DUE_TIME}:00Z`);
  const at = new Date(due - Math.max(0, value) * MINUTES[unit] * 60_000).toISOString();
  return { day: at.slice(0, 10), time: at.slice(11, 16) };
}

/** A snooze is 1 minute to 1 day (normalizeSnoozeOptions). */
const MAX_SNOOZE = 1440;

/** "15", "15m", "2.5h", "1d" to whole minutes; null when it is not a snooze the alert can hold. */
export function snoozeMinutesOf(text: string): number | null {
  const match = /^(\d+(?:\.\d+)?)\s*(m|min|mins|h|hr|hrs|d|day)?$/i.exec(text.trim());
  if (!match) return null;
  const unit = (match[2] ?? "m").toLowerCase()[0];
  const minutes = Number(match[1]) * (unit === "h" ? 60 : unit === "d" ? 1440 : 1);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_SNOOZE) return null;
  return minutes;
}

/** 90 → "1.5h", 1440 → "1d", 15 → "15m". */
export function snoozeLabel(minutes: number): string {
  if (minutes === MAX_SNOOZE) return "1d";
  if (minutes >= 60 && (minutes * 2) % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
}

/** The alert's stored "5,10,15" as chips. */
export function snoozeLabels(stored: string): string[] {
  return stored
    .split(",")
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isInteger(value) && value > 0)
    .map(snoozeLabel);
}

/** The chips back to the stored list; a chip that is not a snooze is left out. */
export function snoozeStored(labels: readonly string[]): string {
  return labels
    .map(snoozeMinutesOf)
    .filter((value): value is number => value !== null)
    .join(",");
}

/** The longest snooze an alert takes from the snooze popover: 30 days (snoozeTodoAlertAction). */
export const MAX_SNOOZE_MINUTES = 43_200;

export const SNOOZE_UNITS = ["minutes", "hours", "days"] as const;
export type SnoozeUnit = (typeof SNOOZE_UNITS)[number];

/** Whole minutes from the browser's wall clock ("YYYY-MM-DDTHH:MM:SS") to `days` ahead at `time`. */
export function minutesUntil(localNow: string, days: number, time: string = DUE_TIME): number {
  const now = Date.parse(`${localNow}Z`);
  const target = new Date(now);
  target.setUTCDate(target.getUTCDate() + days);
  const [hours, minutes] = time.split(":").map(Number);
  target.setUTCHours(hours ?? 0, minutes ?? 0, 0, 0);
  return Math.max(1, Math.round((target.getTime() - now) / 60_000));
}

/** The snooze popover's two fixed choices: tomorrow at 09:00 and the coming Monday at 09:00. */
export function snoozeTargets(localNow: string): { tomorrow: number; nextMonday: number } {
  const weekday = new Date(`${localNow}Z`).getUTCDay();
  return {
    tomorrow: minutesUntil(localNow, 1),
    nextMonday: minutesUntil(localNow, (8 - weekday) % 7 || 7),
  };
}

/** "2.5" hours to 150 minutes; null when it is not a snooze of 1 minute to 30 days. */
export function customSnoozeMinutes(value: string, unit: SnoozeUnit): number | null {
  const amount = Number(value);
  if (!value.trim() || !Number.isFinite(amount) || amount <= 0) return null;
  const minutes = Math.round(amount * (unit === "days" ? 1440 : unit === "hours" ? 60 : 1));
  return minutes >= 1 && minutes <= MAX_SNOOZE_MINUTES ? minutes : null;
}
