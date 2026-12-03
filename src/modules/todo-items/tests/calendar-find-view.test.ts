import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { messages } from "@/lib/messages";
import {
  CalendarFindBar,
  CalendarFindMarksProvider,
  FindHiddenNote,
  dayFindClass,
  entryFindClass,
  type CalendarFind,
  type CalendarFindMarks,
} from "../components/calendar-find";

const C = messages.todoItems.calendar;
const R = messages.richText;
const noop = () => undefined;

const marks = (hidden: number): CalendarFindMarks => ({
  entry: () => "none",
  day: () => "none",
  hiddenOn: () => hidden,
  currentHiddenOn: () => false,
});

const Provider = CalendarFindMarksProvider as (props: {
  marks: CalendarFindMarks;
  children?: ReactNode;
}) => ReactNode;

const note = (provided?: CalendarFindMarks) => {
  const child = createElement(FindHiddenNote, { day: "2026-11-04" });
  return renderToStaticMarkup(
    provided ? createElement(Provider, { marks: provided }, child) : child,
  );
};

function bar(over: Partial<CalendarFind> = {}) {
  const find: CalendarFind = {
    open: true,
    query: "",
    total: 0,
    position: 0,
    focusRequest: 1,
    marks: marks(0),
    setQuery: noop,
    step: noop,
    close: noop,
    ...over,
  };
  return renderToStaticMarkup(
    createElement(CalendarFindBar, {
      find,
      monthLabel: "November 2026",
      onPreviousMonth: noop,
      onNextMonth: noop,
    }),
  );
}

describe("FindHiddenNote", () => {
  it("tells the row how many matches it hides", () => {
    const html = note(marks(2));
    expect(html).toContain('data-testid="calendar-more-match"');
    expect(html).toContain(C.findHidden(2));
  });

  it("says nothing when the row hides no match, or when no search is open", () => {
    expect(note(marks(0))).toBe("");
    expect(note()).toBe("");
  });
});

describe("find classes", () => {
  it("leave an unmatched entry and day as they are", () => {
    expect(entryFindClass("none")).toBe("");
    expect(dayFindClass("none")).toBe("");
  });

  it("tell the current match from the others", () => {
    expect(entryFindClass("match")).not.toBe("");
    expect(entryFindClass("current")).not.toBe(entryFindClass("match"));
    expect(dayFindClass("match")).not.toBe("");
    expect(dayFindClass("current")).not.toBe(dayFindClass("match"));
  });
});

describe("CalendarFindBar", () => {
  it("is a search region the page shortcut can recognise as its own", () => {
    const html = bar();
    expect(html).toContain('role="search"');
    expect(html).toContain("data-calendar-find");
    expect(html).toContain(`aria-label="${C.find}"`);
  });

  it("shows no count and no warning before anything is typed", () => {
    const html = bar();
    expect(html).not.toContain("calendar-find-none");
    expect(html).toMatch(/data-testid="calendar-find-count"[^>]*><\/span>/);
  });

  it("counts the matches from the current one", () => {
    const html = bar({ query: "rebar", total: 3, position: 2 });
    expect(html).toContain(R.matchCount(2, 3));
    expect(html).not.toContain("calendar-find-none");
  });

  it("says plainly that the month has no match, and offers the months either side", () => {
    const html = bar({ query: "zulu" });
    expect(html).toContain(R.noMatches);
    expect(html).toContain('data-testid="calendar-find-none"');
    expect(html).toContain(C.findNone("November 2026"));
    expect(html).toContain(`>${C.previous}</button>`);
    expect(html).toContain(`>${C.next}</button>`);
  });

  it("treats a blank query as no search", () => {
    const html = bar({ query: "   " });
    expect(html).not.toContain("calendar-find-none");
    expect(html).not.toContain(R.noMatches);
  });
});
