import type { z } from "zod";
import { messages } from "@/lib/messages";
import { isYearly, type MonthMode, type RecurrenceRule, type RepeatUnit } from "./recurrence";

/** The Repeat section's form state and its mapping to a rule (ADR-0059), kept apart from React. */

const R = messages.todoItems.repeat;

export type Ending = "never" | "on" | "after";
export type RuleErrors = Partial<Record<keyof RecurrenceRule, string>>;

export interface Draft {
  unit: RepeatUnit;
  every: string;
  startTime: string;
  weekdays: number;
  monthMode: MonthMode;
  ordinal: number;
  weekday: number;
  ending: Ending;
  endsOn: string;
  endsAfter: string;
  monthDay: number;
  scheduleBasis: "scheduled" | "completion";
  weekendHandling: "allow" | "prevFri" | "nextMon";
  yearMonth: number;
  yearDay: number;
}

/**
 * The draft a preset chip sets. Week presets keep the days already picked (the start's weekday
 * at first); Weekly and Bi-weekly leave the Mon–Fri set of Weekdays for a single Monday.
 */
export function applyPreset(draft: Draft, preset: string): Draft {
  const days = draft.weekdays && draft.weekdays !== WORKWEEK ? draft.weekdays : bit(1);
  const month = (every: string): Draft => ({
    ...draft,
    unit: "Month",
    every,
    monthMode: draft.monthMode === "NthWeekday" && every !== "12" ? "NthWeekday" : "DayOfMonth",
  });
  switch (preset) {
    case "Daily":
      return { ...draft, unit: "Day", every: "1" };
    case "Weekdays":
      return { ...draft, unit: "Week", every: "1", weekdays: WORKWEEK };
    case "Weekly":
      return { ...draft, unit: "Week", every: "1", weekdays: days };
    case "Bi-weekly":
      return { ...draft, unit: "Week", every: "2", weekdays: days };
    case "Monthly":
      return month("1");
    case "Quarterly":
      return month("3");
    case "Yearly":
      return month("12");
    default:
      return draft;
  }
}

export const PRESETS = [
  "None",
  "Daily",
  "Weekdays",
  "Weekly",
  "Bi-weekly",
  "Monthly",
  "Quarterly",
  "Yearly",
  "Custom",
] as const;
export type Preset = (typeof PRESETS)[number];

/** Monday to Friday in the Weekdays bitmask. */
export const WORKWEEK = 1 | 2 | 4 | 8 | 16;

/** The preset a draft matches, so the chips follow every edit; Custom when none does. */
export function presetOf(d: Draft): Exclude<Preset, "None"> {
  const every = Number(d.every);
  if (d.unit === "Day" && every === 1) return "Daily";
  if (d.unit === "Week" && every === 1 && d.weekdays === WORKWEEK) return "Weekdays";
  if (d.unit === "Week" && every === 1) return "Weekly";
  if (d.unit === "Week" && every === 2) return "Bi-weekly";
  if (d.unit === "Month" && every === 1) return "Monthly";
  if (d.unit === "Month" && every === 3) return "Quarterly";
  if (d.unit === "Month" && every === 12) return "Yearly";
  return "Custom";
}

const shortDate = (ymd: string) => {
  const date = new Date(`${ymd}T00:00:00Z`);
  return `${R.months[date.getUTCMonth()].slice(0, 3)} ${date.getUTCDate()}`;
};

/** The rule in one line, as the prototype's live summary: "Every 2 weeks on Mon, Wed · 10×". */
export function summaryOf(rule: RecurrenceRule): string {
  const S = R.summary;
  const n = rule.every;
  let core: string;
  if (rule.unit === "Hour") core = S.everyHour(n);
  else if (rule.unit === "Day") core = S.everyDay(n);
  else if (rule.unit === "Week") {
    const days = WEEKDAYS.filter((d) => ((rule.weekdays ?? 0) & bit(d)) !== 0);
    core =
      n === 1 && rule.weekdays === WORKWEEK
        ? S.weekdays
        : `${S.everyWeek(n)}${days.length ? ` ${S.on(days.map((d) => R.weekdays[d - 1]).join(", "))}` : ""}`;
  } else if (isYearly(rule)) {
    core = `${S.everyYear(n / 12)} ${S.on(`${R.months[rule.yearMonth!].slice(0, 3)} ${rule.yearDay}`)}`;
  } else {
    const on =
      rule.monthMode === "LastDay"
        ? S.onLastDay
        : rule.monthMode === "NthWeekday"
          ? S.onNth(
              R.ordinals[(rule.ordinal ?? 1) as keyof typeof R.ordinals],
              R.weekdays[(rule.weekday ?? 1) - 1],
            )
          : rule.monthDay != null
            ? S.onDay(rule.monthDay)
            : "";
    core = `${S.everyMonth(n)}${on ? ` ${on}` : ""}`;
  }
  const parts = [core];
  if (rule.unit !== "Hour" && rule.weekendHandling === "prevFri") parts.push(S.toFriday);
  if (rule.unit !== "Hour" && rule.weekendHandling === "nextMon") parts.push(S.toMonday);
  if (rule.endsOn) parts.push(S.until(shortDate(rule.endsOn)));
  if (rule.endsAfter) parts.push(S.times(rule.endsAfter));
  return parts.join(" ");
}

export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export const bit = (weekday: number) => 1 << (weekday - 1);
/** 1 (Monday) to 7 (Sunday) for a "YYYY-MM-DD" day. */
const weekdayOf = (ymd: string) => ((new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

export function draftOf(saved: RecurrenceRule | null, startDate: string): Draft {
  const startWeekday = weekdayOf(startDate);
  return {
    unit: saved?.unit ?? "Week",
    every: String(saved?.every ?? 1),
    startTime: saved?.startTime?.slice(0, 5) ?? "09:00",
    weekdays: saved?.weekdays ?? bit(startWeekday),
    monthMode: saved?.monthMode ?? "DayOfMonth",
    ordinal: saved?.ordinal ?? 1,
    weekday: saved?.weekday ?? startWeekday,
    ending: saved?.endsOn ? "on" : saved?.endsAfter ? "after" : "never",
    endsOn: saved?.endsOn ?? "",
    endsAfter: String(saved?.endsAfter ?? 10),
    monthDay: saved?.monthDay ?? (Number(startDate.slice(8, 10)) || 1),
    // Only the scheduled basis is offered: dates are worked out from the rule, never re-anchored on
    // completion, so a rule saved "after completion" is saved back on the scheduled basis.
    scheduleBasis: "scheduled",
    weekendHandling: saved?.weekendHandling ?? "allow",
    yearMonth: saved?.yearMonth ?? Number(startDate.slice(5, 7)) - 1,
    yearDay: saved?.yearDay ?? (Number(startDate.slice(8, 10)) || 1),
  };
}

/** The form shows Year(s): a month rule every 12, 24… months. */
export function draftIsYearly(d: Draft): boolean {
  const every = Number(d.every);
  return d.unit === "Month" && every > 0 && every % 12 === 0;
}

/** The rule the draft describes; only the fields its unit and ending use are set. */
export function ruleOf(d: Draft): RecurrenceRule {
  const month = d.unit === "Month";
  const yearly = draftIsYearly(d);
  const nth = month && !yearly && d.monthMode === "NthWeekday";
  return {
    unit: d.unit,
    every: Number(d.every),
    startTime: d.unit === "Hour" ? d.startTime || null : null,
    weekdays: d.unit === "Week" ? d.weekdays || null : null,
    monthMode: month ? (yearly ? "DayOfMonth" : d.monthMode) : null,
    ordinal: nth ? d.ordinal : null,
    weekday: nth ? d.weekday : null,
    endsOn: d.ending === "on" ? d.endsOn : null,
    endsAfter: d.ending === "after" ? Number(d.endsAfter) : null,
    monthDay: month && !draftIsYearly(d) && d.monthMode === "DayOfMonth" ? d.monthDay : null,
    scheduleBasis: d.scheduleBasis,
    weekendHandling: d.weekendHandling,
    yearMonth: draftIsYearly(d) ? d.yearMonth : null,
    yearDay: draftIsYearly(d) ? d.yearDay : null,
  };
}

/** How it repeats, leaving out when it ends: changing this drops future occurrence rows. */
export const patternKey = (r: RecurrenceRule) =>
  JSON.stringify([
    r.unit,
    r.every,
    r.startTime?.slice(0, 5) ?? null,
    r.weekdays,
    r.monthMode,
    r.ordinal,
    r.weekday,
    r.monthDay ?? null,
    r.yearMonth ?? null,
    r.yearDay ?? null,
    r.weekendHandling ?? "allow",
  ]);

const RANGE_MESSAGES: RuleErrors = {
  every: R.everyRange,
  endsAfter: R.endsAfterRange,
  endsOn: R.endsOnMissing,
};

/** One message per field: a rule's own sentence, else the proc's range words. */
export function errorsOf(error: z.ZodError): RuleErrors {
  const out: RuleErrors = {};
  for (const issue of error.issues) {
    const key = issue.path[0] as keyof RecurrenceRule;
    out[key] ??=
      issue.code === "custom" ? issue.message : (RANGE_MESSAGES[key] ?? messages.errors.VALIDATION);
  }
  return out;
}
