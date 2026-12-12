import { z } from "zod";

/**
 * Days the calendar marks as not worked. A statutory holiday is set once for the whole app and
 * shows on every project; a vacation day or a day off belongs to one person and only that person
 * sees it. A to-do landing on one of these days stays on it: the mark says the day is not worked
 * and moves nothing.
 */
export const NON_WORKING_DAY_KINDS = ["vacation", "holiday", "off", "sick", "training"] as const;

export type NonWorkingDayKind = (typeof NON_WORKING_DAY_KINDS)[number];

/** The marks the client picked, in the order he sent them. */
export const NON_WORKING_DAY_ICONS = [
  "sun",
  "palm-tree",
  "tent",
  "beach-umbrella",
  "aeroplane",
  "suitcase",
  "thermometer",
  "books",
] as const;

export type NonWorkingDayIcon = (typeof NON_WORKING_DAY_ICONS)[number];

export const DEFAULT_NON_WORKING_DAY_ICON: Record<NonWorkingDayKind, NonWorkingDayIcon> = {
  vacation: "beach-umbrella",
  holiday: "sun",
  off: "tent",
  sick: "thermometer",
  training: "books",
};

/** The most days one save may mark, which covers the mini calendar's month. */
export const MAX_NON_WORKING_DAYS_PER_SAVE = 62;

/** The longest window one read may ask for: the duration sums read a few years at a time. */
export const MAX_NON_WORKING_DAY_WINDOW = 1100;

export const MAX_NON_WORKING_DAY_NOTE_LEN = 120;

const DAY_MS = 86_400_000;

const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const ms = Date.parse(`${value}T00:00:00Z`);
    return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === value;
  }, "Pick a real date");

const note = z
  .string()
  .trim()
  .max(MAX_NON_WORKING_DAY_NOTE_LEN)
  .refine((value) => !/<[A-Za-z!/]/.test(value), "Plain text only")
  .nullish()
  .transform((value) => (value ? value : null));

/**
 * The kind decides who the days belong to, so nothing else has to be passed: a statutory holiday
 * is everyone's and only an administrator may add one, which the proc enforces; vacation and days
 * off are the signed-in person's own.
 */
export const createNonWorkingDaysInput = z
  .object({
    kind: z.enum(NON_WORKING_DAY_KINDS),
    icon: z.enum(NON_WORKING_DAY_ICONS),
    note: note,
    dates: z.array(isoDay).min(1).max(MAX_NON_WORKING_DAYS_PER_SAVE),
    /** Someone's time off (ADR-0089); left out, the days are the signed-in person's own. */
    personId: z.number().int().positive().nullish(),
  })
  .refine((input) => input.personId == null || input.kind !== "holiday", {
    message: "A statutory holiday is everyone's",
    path: ["kind"],
  })
  .transform((input) => ({
    ...input,
    personId: input.personId ?? null,
    note: input.personId == null ? input.note : null,
    dates: [...new Set(input.dates)].sort(),
  }));

export type CreateNonWorkingDaysInput = z.input<typeof createNonWorkingDaysInput>;

export const deleteNonWorkingDayInput = z.object({
  nonWorkingDayId: z.number().int().positive(),
  rowVer: z.coerce.number().int().positive(),
});

export type DeleteNonWorkingDayInput = z.input<typeof deleteNonWorkingDayInput>;

export const listNonWorkingDaysInput = z
  .object({ from: isoDay, to: isoDay })
  .refine((input) => input.from <= input.to, { message: "The window ends before it starts" })
  .refine(
    (input) =>
      (Date.parse(`${input.to}T00:00:00Z`) - Date.parse(`${input.from}T00:00:00Z`)) / DAY_MS + 1 <=
      MAX_NON_WORKING_DAY_WINDOW,
    { message: "That is too long a stretch to read at once" },
  );

export type ListNonWorkingDaysInput = z.input<typeof listNonWorkingDaysInput>;

const dayValue = z.union([z.string(), z.date()]).transform((value) =>
  typeof value === "string"
    ? value.slice(0, 10)
    : // A DATE column arrives as a Date at UTC midnight.
      value.toISOString().slice(0, 10),
);

export const nonWorkingDayRowSchema = z
  .object({
    NonWorkingDayId: z.number().int().positive(),
    UserId: z.number().int().positive().nullable(),
    PersonId: z.number().int().positive().nullable().default(null),
    PersonName: z.string().nullable().default(null),
    CanEdit: z.boolean().default(true),
    Date: dayValue,
    DayKind: z.enum(NON_WORKING_DAY_KINDS),
    Icon: z.enum(NON_WORKING_DAY_ICONS),
    Note: z.string().nullable(),
    RowVer: z.coerce.number().int().nonnegative(),
  })
  .transform((row) => ({
    nonWorkingDayId: row.NonWorkingDayId,
    userId: row.UserId,
    /** holiday: everyone's; own: the viewer's private days; person: someone's time off. */
    scope:
      row.UserId !== null
        ? ("own" as const)
        : row.PersonId !== null
          ? ("person" as const)
          : ("holiday" as const),
    personId: row.PersonId,
    personName: row.PersonName,
    canEdit: row.CanEdit,
    day: row.Date,
    kind: row.DayKind,
    icon: row.Icon,
    note: row.Note,
    rowVer: row.RowVer,
  }));

export type NonWorkingDay = z.output<typeof nonWorkingDayRowSchema>;
