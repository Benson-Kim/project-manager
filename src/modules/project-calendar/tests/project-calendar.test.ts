import { describe, expect, it } from "vitest";
import {
  CALENDAR_ITEM_KINDS,
  calendarItemHref,
  calendarItemSlot,
  parseCalendarKinds,
  projectCalendarHref,
  toggleCalendarKind,
  type CalendarItem,
} from "../schemas/project-calendar";
import { messages } from "@/lib/messages";

const item = (over: Partial<CalendarItem>): CalendarItem => ({
  kind: "deliverable",
  id: 5,
  title: "Spec",
  startDate: "2026-12-14",
  endDate: "2026-12-14",
  startsAt: null,
  endsAt: null,
  allDay: true,
  status: null,
  visibility: "Shared",
  ...over,
});

describe("project calendar", () => {
  it("labels every kind", () => {
    for (const kind of CALENDAR_ITEM_KINDS)
      expect(messages.projectCalendar.kinds[kind]).toBeTruthy();
  });

  it("links each item inside its project, and holidays and absences nowhere", () => {
    expect(calendarItemHref(9, item({}))).toMatch(/^\/projects\/9\//);
    expect(calendarItemHref(9, item({ kind: "meeting", id: 3 }))).toBe("/projects/9/meetings/3");
    expect(calendarItemHref(9, item({ kind: "holiday" }))).toBeNull();
    expect(calendarItemHref(9, item({ kind: "absence" }))).toBeNull();
  });

  it("gives a timed item without an end one hour, and an all-day item no slot", () => {
    expect(calendarItemSlot(item({}))).toBeNull();
    expect(
      calendarItemSlot(item({ allDay: false, startsAt: "2026-12-14T10:00", endsAt: null })),
    ).toMatchObject({ start: "2026-12-14T10:00", end: "2026-12-14T11:00" });
  });

  it("keeps known kinds in order and drops the rest from the address", () => {
    expect(parseCalendarKinds("meeting,nope,milestone")).toEqual(["milestone", "meeting"]);
    expect(toggleCalendarKind(["meeting"], "milestone")).toEqual(["milestone", "meeting"]);
    expect(toggleCalendarKind(["meeting"], "meeting")).toEqual([]);
    expect(projectCalendarHref(9, { span: "week", anchor: "2026-12-14", kinds: [] })).toBe(
      "/projects/9/calendar?view=project&span=week&week=2026-12-14",
    );
    expect(
      projectCalendarHref(9, { span: "month", anchor: "2026-12", kinds: ["meeting", "todo"] }),
    ).toBe("/projects/9/calendar?view=project&span=month&month=2026-12&kinds=todo%2Cmeeting");
  });
});
