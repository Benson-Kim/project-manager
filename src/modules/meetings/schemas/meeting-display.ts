import { messages } from "@/lib/messages";

const M = messages.meetings;

/**
 * A meeting's times as the list shows them: "09:00–10:30", one time alone, or
 * nothing. Access saved "no time" as 00:00, so a 00:00–00:00 pair is no times.
 * An end past midnight says so: "23:45–01:00 next day".
 */
export function meetingTimes(start: string | null, end: string | null): string {
  if (start === "00:00" && end === "00:00") return "";
  if (start && end) return M.timeRange(start, endsNextDay(start, end) ? M.nextDay(end) : end);
  if (end) return M.timeRange("", end);
  return start ?? "";
}

/** Whether the meeting runs past midnight: an end earlier than the start is the next day's. */
export function endsNextDay(start: string | null, end: string | null): boolean {
  return Boolean(start && end && end < start && end !== "00:00");
}

/** The list's date filters (?from=, ?to=) as dates; a malformed value is no filter. */
export function meetingDateFilter(raw: string | undefined): Date | null {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const date = new Date(`${raw}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "2 attended · 1 apology" for the list and its cards; a count of 0 is left out. */
export function attendanceSummary(attended: number, apologies: number): string {
  return [
    attended > 0 ? M.attendedCount(attended) : null,
    apologies > 0 ? M.apologyCount(apologies) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
