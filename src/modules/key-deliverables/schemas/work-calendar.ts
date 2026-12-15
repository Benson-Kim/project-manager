/**
 * A project's working calendar: which days count when the schedule is measured in working days.
 * Pure functions over YYYY-MM-DD strings; dbo.ufn_WorkCalendar_AddDays and
 * dbo.ufn_WorkCalendar_DiffDays give the same answers in the database, with the same bounds.
 *
 * In Calendar mode every day is a working day and holidays are not read, so a project that never
 * chose a working week schedules exactly as it always has. In the other modes a day works when its
 * weekday is in the workweek mask (bit n = weekday n, Sunday = 0) and it is not a holiday.
 */

/** Must equal CK_Project_WorkingDaysMode in db/migrations/131. */
export const WORKING_DAYS_MODES = ["Calendar", "MonFri", "SunThu"] as const;

export type WorkingDaysMode = (typeof WORKING_DAYS_MODES)[number];

/** Must equal CK_Project_WorkweekMask and DF_Project_WorkweekMask in db/migrations/131. */
export const WORKWEEK_MASK_MIN = 1;
export const WORKWEEK_MASK_MAX = 127;
export const DEFAULT_WORKWEEK_MASK = 62;

/** The week each named mode works; the procs store this mask with the mode. */
export const MODE_WORKWEEK_MASK: Readonly<Record<WorkingDaysMode, number>> = {
  Calendar: WORKWEEK_MASK_MAX,
  MonFri: 62,
  SunThu: 31,
};

/**
 * Calendar days one working day may be looked for in, beyond seven per working day: room for
 * holidays. Must equal @HolidaySlack in dbo.ufn_WorkCalendar_AddDays.
 */
export const HOLIDAY_SLACK_DAYS = 3660;

export type WorkCalendar = {
  mode: WorkingDaysMode;
  workweekMask: number;
  holidays: ReadonlySet<string>;
};

const DAY_MS = 86_400_000;
const NO_HOLIDAYS: ReadonlySet<string> = new Set();

/** Every day works: what a project with no working week uses. */
export const EVERY_DAY: WorkCalendar = {
  mode: "Calendar",
  workweekMask: WORKWEEK_MASK_MAX,
  holidays: NO_HOLIDAYS,
};

export function isWorkingDaysMode(value: unknown): value is WorkingDaysMode {
  return typeof value === "string" && (WORKING_DAYS_MODES as readonly string[]).includes(value);
}

export function isWorkweekMask(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= WORKWEEK_MASK_MIN &&
    value <= WORKWEEK_MASK_MAX
  );
}

/** The calendar a project's settings describe. Holidays are kept only when they can matter. */
export function calendarFor(
  mode: WorkingDaysMode,
  workweekMask: number,
  holidays: Iterable<string>,
): WorkCalendar {
  if (!isWorkweekMask(workweekMask)) {
    throw new RangeError(`A workweek mask is ${WORKWEEK_MASK_MIN} to ${WORKWEEK_MASK_MAX}`);
  }
  if (mode === "Calendar") return { mode, workweekMask, holidays: NO_HOLIDAYS };
  return { mode, workweekMask, holidays: new Set(holidays) };
}

/** Days since 1970-01-01 for a YYYY-MM-DD string. */
function dayNumber(iso: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) throw new RangeError(`Not a YYYY-MM-DD date: ${iso}`);
  const time = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(time)) throw new RangeError(`Not a date: ${iso}`);
  return Math.round(time / DAY_MS);
}

function isoOf(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** Sunday = 0; 1970-01-01 was a Thursday. */
function weekday(day: number): number {
  return (((day + 4) % 7) + 7) % 7;
}

function popcount(mask: number): number {
  let count = 0;
  for (let bit = 0; bit < 7; bit += 1) if ((mask >> bit) & 1) count += 1;
  return count;
}

const holidayDays = new WeakMap<ReadonlySet<string>, number[]>();

/** The holidays as day numbers, parsed once per set. */
function holidaysOf(cal: WorkCalendar): number[] {
  let days = holidayDays.get(cal.holidays);
  if (!days) {
    days = [...cal.holidays].map(dayNumber);
    holidayDays.set(cal.holidays, days);
  }
  return days;
}

function worksOnWeekday(day: number, cal: WorkCalendar): boolean {
  return ((cal.workweekMask >> weekday(day)) & 1) === 1;
}

function works(day: number, cal: WorkCalendar): boolean {
  if (cal.mode === "Calendar") return true;
  return worksOnWeekday(day, cal) && !cal.holidays.has(isoOf(day));
}

/** Working days in (from, to], for from <= to. */
function workingDaysAfter(from: number, to: number, cal: WorkCalendar): number {
  const span = to - from;
  const weeks = Math.floor(span / 7);
  let count = weeks * popcount(cal.workweekMask);
  for (let day = from + weeks * 7 + 1; day <= to; day += 1) {
    if (worksOnWeekday(day, cal)) count += 1;
  }
  for (const holiday of holidaysOf(cal)) {
    if (holiday > from && holiday <= to && worksOnWeekday(holiday, cal)) count -= 1;
  }
  return count;
}

function addDayNumbers(day: number, days: number, cal: WorkCalendar): number {
  if (cal.mode === "Calendar" || days === 0) return day + days;
  const step = days > 0 ? 1 : -1;
  const maxScan = 7 * Math.abs(days) + HOLIDAY_SLACK_DAYS;
  let left = Math.abs(days);
  let at = day;
  for (let scanned = 0; left > 0 && scanned < maxScan; scanned += 1) {
    at += step;
    if (works(at, cal)) left -= 1;
  }
  return at;
}

function diffDayNumbers(start: number, end: number, cal: WorkCalendar): number {
  if (cal.mode === "Calendar") return end - start;
  return end >= start ? workingDaysAfter(start, end, cal) : -workingDaysAfter(end, start, cal);
}

export function isWorkingDay(date: string, cal: WorkCalendar): boolean {
  return works(dayNumber(date), cal);
}

/**
 * The day `days` working days after `date` (before it when negative). Zero is the date itself,
 * working or not. The search is bounded, so a calendar of holidays only still returns.
 */
export function addWorkingDays(date: string, days: number, cal: WorkCalendar): string {
  return isoOf(addDayNumbers(dayNumber(date), days, cal));
}

/**
 * The working days from `start` to `end`: those in (start, end], negative when `end` is earlier.
 * addWorkingDays(start, diffWorkingDays(start, end)) is `end` whenever `end` is a working day.
 */
export function diffWorkingDays(start: string, end: string, cal: WorkCalendar): number {
  return diffDayNumbers(dayNumber(start), dayNumber(end), cal);
}

/*
 * The same rules over the UTC-midnight Dates the work breakdown stores.
 */

const dayOfDate = (date: Date) => Math.floor(date.getTime() / DAY_MS);
const dateOfDay = (day: number) => new Date(day * DAY_MS);

export function isWorkingDate(date: Date, cal: WorkCalendar): boolean {
  return works(dayOfDate(date), cal);
}

export function shiftWorkingDays(date: Date, days: number, cal: WorkCalendar): Date {
  return dateOfDay(addDayNumbers(dayOfDate(date), days, cal));
}

export function workingDayDiff(start: Date, end: Date, cal: WorkCalendar): number {
  return diffDayNumbers(dayOfDate(start), dayOfDate(end), cal);
}

/** Working days a bar covers, both ends included; 0 for one drawn backwards. */
export function workingSpanDays(start: Date, end: Date, cal: WorkCalendar): number {
  const from = dayOfDate(start);
  const to = dayOfDate(end);
  return to < from ? 0 : diffDayNumbers(from - 1, to, cal);
}

/** The first working day on or after `date`. */
export function nextWorkingDate(date: Date, cal: WorkCalendar): Date {
  return dateOfDay(addDayNumbers(dayOfDate(date) - 1, 1, cal));
}

/** Runs of non-working days between two dates, both included, for shading a timeline. */
export function nonWorkingRuns(
  from: Date,
  to: Date,
  cal: WorkCalendar,
): { start: Date; days: number }[] {
  if (cal.mode === "Calendar") return [];
  const runs: { start: Date; days: number }[] = [];
  let runStart: number | null = null;
  const last = dayOfDate(to);
  for (let day = dayOfDate(from); day <= last + 1; day += 1) {
    const off = day <= last && !works(day, cal);
    if (off && runStart === null) runStart = day;
    if (!off && runStart !== null) {
      runs.push({ start: dateOfDay(runStart), days: day - runStart });
      runStart = null;
    }
  }
  return runs;
}
