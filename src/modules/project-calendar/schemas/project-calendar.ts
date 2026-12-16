import { z } from "zod";
import { isCalendarDay } from "@/lib/day-input";
import { messages } from "@/lib/messages";
import { buildLocationHref, type CrossLinkModuleKey } from "@/modules/cross-links/schemas/location";
import { addDays } from "@/modules/todo-items/planner";

/** Everything dated in a project, as dbo.usp_ProjectCalendar_List names it, in filter order. */
export const CALENDAR_ITEM_KINDS = [
  "todo",
  "deliverable",
  "milestone",
  "meeting",
  "action-item",
  "sprint",
  "board-card",
  "risk-issue",
  "supplier-contract",
  "holiday",
  "absence",
] as const;

export type CalendarItemKind = (typeof CALENDAR_ITEM_KINDS)[number];

/** The widest window the proc reads at once. */
export const CALENDAR_MAX_DAYS = 1100;

const DAY_MS = 86_400_000;

const day = z.string().refine(isCalendarDay, "Pick a real date");

export const projectCalendarInput = z
  .strictObject({
    projectId: z.number().int().positive(),
    from: day,
    to: day,
    kinds: z
      .array(z.enum(CALENDAR_ITEM_KINDS))
      .min(1)
      .max(CALENDAR_ITEM_KINDS.length)
      .transform((items) => CALENDAR_ITEM_KINDS.filter((kind) => items.includes(kind)))
      .optional(),
  })
  .refine((input) => input.from <= input.to, { message: "The window ends before it starts" })
  .refine((input) => daySpan(input.from, input.to) <= CALENDAR_MAX_DAYS, {
    message: "That is too long a stretch to read at once",
  });

export type ProjectCalendarInput = z.input<typeof projectCalendarInput>;

export function daySpan(from: string, to: string): number {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS + 1;
}

/** A DATE column arrives as a Date at UTC midnight. */
const dayValue = z
  .union([z.string(), z.date()])
  .transform((value) =>
    typeof value === "string" ? value.slice(0, 10) : value.toISOString().slice(0, 10),
  );

/** A DATETIME2 holds the wall-clock time as typed; the driver reads it as UTC. */
const wallClock = z
  .union([z.string(), z.date()])
  .nullable()
  .transform((value) =>
    value === null
      ? null
      : typeof value === "string"
        ? value.slice(0, 16)
        : value.toISOString().slice(0, 16),
  );

export const calendarItemRowSchema = z
  .object({
    ItemKind: z.enum(CALENDAR_ITEM_KINDS),
    ItemId: z.number().int().positive(),
    Title: z.string().nullable(),
    StartDate: dayValue,
    EndDate: dayValue,
    StartsAt: wallClock,
    EndsAt: wallClock,
    AllDay: z.boolean(),
    Status: z.string().nullable(),
    VisibilityScope: z.string().nullable(),
  })
  .transform((row) => ({
    kind: row.ItemKind,
    id: row.ItemId,
    title: row.Title?.trim() || null,
    startDate: row.StartDate,
    endDate: row.EndDate < row.StartDate ? row.StartDate : row.EndDate,
    startsAt: row.AllDay ? null : row.StartsAt,
    endsAt: row.AllDay ? null : row.EndsAt,
    allDay: row.AllDay || row.StartsAt === null,
    status: row.Status,
    visibility: row.VisibilityScope,
  }));

export type CalendarItem = z.output<typeof calendarItemRowSchema>;

/** One item's key on a page: an absence or holiday is one row per person per day. */
export function calendarItemKey(item: CalendarItem): string {
  return `${item.kind}-${item.id}-${item.startDate}`;
}

/** What an item is called on the calendar; a holiday or absence with no name says what it is. */
export function calendarItemTitle(item: CalendarItem): string {
  return item.title ?? messages.projectCalendar.kinds[item.kind];
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * The item's time block, "YYYY-MM-DDTHH:MM" at both ends, for the side-by-side
 * layout. A meeting with no end time holds an hour, by midnight; a to-do may run on past it.
 */
export function calendarItemSlot(item: CalendarItem): { start: string; end: string } | null {
  if (item.allDay || item.startsAt === null) return null;
  const start = item.startsAt;
  const midnight = `${addDays(start.slice(0, 10), 1)}T00:00`;
  const startMinutes = Number(start.slice(11, 13)) * 60 + Number(start.slice(14, 16));
  const fallback = startMinutes + 60;
  const fallbackEnd =
    fallback >= 24 * 60
      ? midnight
      : `${start.slice(0, 10)}T${pad(Math.floor(fallback / 60))}:${pad(fallback % 60)}`;
  return { start, end: item.endsAt && item.endsAt > start ? item.endsAt : fallbackEnd };
}

interface KindRoute {
  module: CrossLinkModuleKey;
  /** False when the page cannot open the item itself (it opens the list). */
  opensRecord: boolean;
}

const KIND_ROUTES: Record<CalendarItemKind, KindRoute | null> = {
  todo: { module: "todo", opensRecord: true },
  deliverable: { module: "deliverables", opensRecord: true },
  milestone: { module: "deliverables", opensRecord: true },
  meeting: { module: "meetings", opensRecord: true },
  "action-item": { module: "meetings", opensRecord: false },
  sprint: { module: "board", opensRecord: false },
  "board-card": { module: "board", opensRecord: false },
  "risk-issue": { module: "risks-issues", opensRecord: true },
  "supplier-contract": { module: "suppliers", opensRecord: true },
  holiday: null,
  absence: null,
};

/** The page an item opens on, or null for a day mark (holiday, absence). */
export function calendarItemHref(projectId: number, item: CalendarItem): string | null {
  const route = KIND_ROUTES[item.kind];
  if (!route) return null;
  const entityId = route.opensRecord ? item.id : null;
  return buildLocationHref({
    moduleKey: route.module,
    projectId,
    entityId,
    subEntityId: null,
    anchorKind: entityId === null ? "page" : "record",
    anchorKey: null,
  });
}

/** The days an item covers inside [from, to], one entry per day. */
export function itemDays(item: CalendarItem, from: string, to: string): string[] {
  const first = item.startDate < from ? from : item.startDate;
  const last = item.endDate > to ? to : item.endDate;
  const days: string[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) days.push(d);
  return days;
}

/** Items keyed by each day they touch, in the proc's order. */
export function itemsByDay(
  items: readonly CalendarItem[],
  from: string,
  to: string,
): Map<string, CalendarItem[]> {
  const byDay = new Map<string, CalendarItem[]>();
  for (const item of items) {
    for (const d of itemDays(item, from, to)) {
      const list = byDay.get(d) ?? [];
      list.push(item);
      byDay.set(d, list);
    }
  }
  return byDay;
}

/** `?kinds=` as the filter pills hold it: unknown names are dropped, none means every kind. */
export function parseCalendarKinds(raw: string | string[] | undefined): CalendarItemKind[] {
  const joined = Array.isArray(raw) ? raw.join(",") : (raw ?? "");
  const picked = new Set(joined.split(",").map((part) => part.trim().toLowerCase()));
  return CALENDAR_ITEM_KINDS.filter((kind) => picked.has(kind));
}

export const CALENDAR_SPANS = ["month", "week"] as const;
export type CalendarSpan = (typeof CALENDAR_SPANS)[number];

/** The Monday on or before `value`. */
export function weekStart(value: string): string {
  const weekday = new Date(`${value}T00:00:00Z`).getUTCDay();
  return addDays(value, -((weekday + 6) % 7));
}

// ---- Calendar links (subscription feeds) ----

export const FEED_LABEL_MAX = 100;

export const createFeedTokenInput = z.strictObject({
  projectId: z.number().int().positive(),
  label: z
    .string()
    .trim()
    .max(FEED_LABEL_MAX)
    .transform((value) => (value === "" ? null : value))
    .nullable()
    .optional(),
});

export type CreateFeedTokenInput = z.input<typeof createFeedTokenInput>;

export const revokeFeedTokenInput = z.strictObject({
  calendarFeedTokenId: z.number().int().positive(),
});

const instant = z.union([z.string(), z.date()]).transform((value) => new Date(value).toISOString());

export const feedTokenRowSchema = z
  .object({
    CalendarFeedTokenId: z.number().int().positive(),
    ProjectId: z.number().int().positive(),
    ProjectName: z.string().nullable(),
    Label: z.string().nullable(),
    CreatedAtUtc: instant,
    LastUsedAtUtc: instant.nullable(),
  })
  .transform((row) => ({
    calendarFeedTokenId: row.CalendarFeedTokenId,
    projectId: row.ProjectId,
    projectName: row.ProjectName,
    label: row.Label,
    createdAtUtc: row.CreatedAtUtc,
    lastUsedAtUtc: row.LastUsedAtUtc,
  }));

export type FeedToken = z.output<typeof feedTokenRowSchema>;

export const feedTokenOwnerSchema = z
  .object({
    UserId: z.number().int().positive(),
    ProjectId: z.number().int().positive(),
    TimeZone: z.string().nullable(),
  })
  .transform((row) => ({
    userId: row.UserId,
    projectId: row.ProjectId,
    timeZone: row.TimeZone,
  }));

export type FeedTokenOwner = z.output<typeof feedTokenOwnerSchema>;

/** Where a calendar app reads a link: the path only, after the server's own address. */
export const CALENDAR_FEED_PATH = "/api/calendar-feed";

export function calendarFeedPath(token: string): string {
  return `${CALENDAR_FEED_PATH}/${encodeURIComponent(token)}`;
}

/** What the whole-project calendar shows: its span, where it starts and the kinds picked. */
export interface CalendarPageState {
  span: CalendarSpan;
  /** "YYYY-MM" for a month, the Monday "YYYY-MM-DD" for a week. */
  anchor: string;
  /** Empty means every kind. */
  kinds: readonly CalendarItemKind[];
}

export function projectCalendarHref(projectId: number, state: CalendarPageState): string {
  const params = new URLSearchParams({ view: "project", span: state.span });
  params.set(state.span === "month" ? "month" : "week", state.anchor);
  if (state.kinds.length > 0 && state.kinds.length < CALENDAR_ITEM_KINDS.length) {
    params.set("kinds", CALENDAR_ITEM_KINDS.filter((k) => state.kinds.includes(k)).join(","));
  }
  return `/projects/${projectId}/calendar?${params.toString()}`;
}

/** The kinds after one pill is pressed: on adds it, off drops it; none left means every kind. */
export function toggleCalendarKind(
  kinds: readonly CalendarItemKind[],
  kind: CalendarItemKind,
): CalendarItemKind[] {
  const next = kinds.includes(kind) ? kinds.filter((k) => k !== kind) : [...kinds, kind];
  return CALENDAR_ITEM_KINDS.filter((k) => next.includes(k));
}
