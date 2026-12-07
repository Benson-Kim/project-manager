const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * A calendar day typed as exactly "YYYY-MM-DD", inside what a SQL DATE stores (0001-01-01 to
 * 9999-12-31). Nothing Date.parse would guess at: no other layout, no time, no zone, so the
 * server's own time zone can never move the day.
 */
export function isCalendarDay(value: string): boolean {
  const match = DAY.exec(value);
  if (!match || Number(match[1]) < 1) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const MONTH = /^\d{4}-\d{2}$/;

/** A calendar month typed as exactly "YYYY-MM", over the same span of years a day may fall in. */
export function isCalendarMonth(value: string): boolean {
  return MONTH.test(value) && isCalendarDay(`${value}-01`);
}
