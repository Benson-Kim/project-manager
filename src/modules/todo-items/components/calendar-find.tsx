"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import { FindControls } from "@/components/ui/rich-text/find-controls";
import { richText as richTextMessages } from "@/lib/messages/notes";
import { todoItems as todoItemsMessages } from "@/lib/messages/todos";
import type { CalendarEntry } from "../calendar";
import {
  FIND_START,
  calendarMatches,
  currentHiddenOn,
  currentMatch,
  dayMark,
  entryMark,
  findShortcutAction,
  stepMatch,
  type FindMark,
} from "../calendar-find";

const C = todoItemsMessages.calendar;
const R = richTextMessages;

export interface CalendarFindMarks {
  entry: (key: string) => FindMark;
  day: (day: string) => FindMark;
  /** How many matches the day keeps behind "+N more". */
  hiddenOn: (day: string) => number;
  currentHiddenOn: (day: string) => boolean;
}

const INACTIVE: CalendarFindMarks = {
  entry: () => "none",
  day: () => "none",
  hiddenOn: () => 0,
  currentHiddenOn: () => false,
};

const MarksContext = createContext<CalendarFindMarks>(INACTIVE);

export const useCalendarFindMarks = () => useContext(MarksContext);

export function CalendarFindMarksProvider({
  marks,
  children,
}: {
  marks: CalendarFindMarks;
  children: ReactNode;
}) {
  return <MarksContext.Provider value={marks}>{children}</MarksContext.Provider>;
}

const ENTRY_CLASS: Record<FindMark, string> = {
  none: "",
  match: "bg-[color-mix(in_srgb,var(--hl-yellow)_55%,transparent)]",
  current: "bg-(--hl-yellow) outline-2 outline-offset-1 outline-accent",
};

const DAY_CLASS: Record<FindMark, string> = {
  none: "",
  match: "outline-2 -outline-offset-2 outline-accent/40",
  current: "outline-2 -outline-offset-2 outline-accent",
};

export const entryFindClass = (mark: FindMark) => ENTRY_CLASS[mark];
export const dayFindClass = (mark: FindMark) => DAY_CLASS[mark];

/** The note a "+N more" row carries when the search matches something it hides. */
export function FindHiddenNote({ day }: { day: string }) {
  const hidden = useCalendarFindMarks().hiddenOn(day);
  if (hidden === 0) return null;
  return (
    <span data-testid="calendar-more-match" className="ml-1 font-semibold text-accent-strong">
      {C.findHidden(hidden)}
    </span>
  );
}

const FIND_BAR = "[data-calendar-find]";
const NOT_TYPED_INTO = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  return target instanceof HTMLInputElement && !NOT_TYPED_INTO.has(target.type);
}

export interface CalendarFind {
  open: boolean;
  query: string;
  total: number;
  /** 1-based; 0 when nothing matches. */
  position: number;
  /** Changes on every Ctrl+F, so a second press focuses the bar again. */
  focusRequest: number;
  marks: CalendarFindMarks;
  setQuery: (query: string) => void;
  step: (direction: 1 | -1) => void;
  close: () => void;
}

interface CalendarFindInput {
  entries: readonly CalendarEntry[];
  month: string;
  shownPerDay: number;
  /** Opens the day list, for a match that "+N more" hides. */
  onShowDay: (day: string) => void;
}

export function useCalendarFind({
  entries,
  month,
  shownPerDay,
  onShowDay,
}: CalendarFindInput): CalendarFind {
  const [open, setOpen] = useState(false);
  const [query, setQueryValue] = useState("");
  const [stored, setStored] = useState(FIND_START);
  const [focusRequest, setFocusRequest] = useState(0);
  const opener = useRef<HTMLElement | null>(null);

  const [seenMonth, setSeenMonth] = useState(month);
  if (seenMonth !== month) {
    setSeenMonth(month);
    setStored(FIND_START);
  }

  const matches = useMemo(
    () => calendarMatches(entries, query, month, shownPerDay),
    [entries, query, month, shownPerDay],
  );
  const total = matches.list.length;
  const cursor = useMemo(
    () => ({ ...stored, index: Math.min(stored.index, Math.max(total - 1, 0)) }),
    [stored, total],
  );
  const current = currentMatch(matches, cursor);

  const marks = useMemo<CalendarFindMarks>(
    () =>
      open
        ? {
            entry: (key) => entryMark(matches, cursor, key),
            day: (day) => dayMark(matches, cursor, day),
            hiddenOn: (day) => matches.hiddenByDay.get(day) ?? 0,
            currentHiddenOn: (day) => currentHiddenOn(matches, cursor, day),
          }
        : INACTIVE,
    [open, matches, cursor],
  );

  const setQuery = useCallback((value: string) => {
    setQueryValue(value);
    setStored(FIND_START);
  }, []);

  const step = useCallback(
    (direction: 1 | -1) => {
      const next = stepMatch(cursor, matches.list, direction);
      setStored(next);
      const target = matches.list[next.index];
      if (target?.hidden) onShowDay(target.day);
    },
    [cursor, matches.list, onShowDay],
  );

  const close = useCallback(() => {
    setOpen(false);
    setQueryValue("");
    setStored(FIND_START);
    const target = opener.current;
    opener.current = null;
    if (target?.isConnected) target.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = findShortcutAction({
        key: event.key,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        inTextField: isTextField(event.target),
        inFindBar: event.target instanceof Element && event.target.closest(FIND_BAR) !== null,
        modalOpen: document.querySelector('[role="dialog"][data-state="open"]') !== null,
      });
      if (action === "ignore") return;
      event.preventDefault();
      if (action === "open") {
        const active = document.activeElement;
        opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
        setOpen(true);
      }
      setFocusRequest((id) => id + 1);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const currentKey = current?.key;
  useEffect(() => {
    if (!open || currentKey === undefined) return;
    const frame = requestAnimationFrame(() => {
      const shown = [...document.querySelectorAll<HTMLElement>('[data-find="current"]')].filter(
        (element) => element.offsetParent !== null,
      );
      shown.at(-1)?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, currentKey]);

  return {
    open,
    query,
    total,
    position: total === 0 ? 0 : cursor.index + 1,
    focusRequest,
    marks,
    setQuery,
    step,
    close,
  };
}

interface CalendarFindBarProps {
  find: CalendarFind;
  monthLabel: string;
  onPreviousMonth: () => void;
  onNextMonth: () => void;
}

/** The find bar of the rich-text editor, for the month on screen. */
export function CalendarFindBar({
  find,
  monthLabel,
  onPreviousMonth,
  onNextMonth,
}: CalendarFindBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const { focusRequest } = find;

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusRequest]);

  const searched = find.query.trim() !== "";
  const status = !searched
    ? ""
    : find.total
      ? R.matchCount(find.position, find.total)
      : R.noMatches;

  return (
    <div
      role="search"
      aria-label={C.find}
      data-calendar-find=""
      className="flex flex-col gap-1 border-b border-line bg-surface p-1"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        find.close();
      }}
    >
      <FindControls
        label={C.find}
        inputRef={inputRef}
        query={find.query}
        onQueryChange={find.setQuery}
        status={status}
        canStep={find.total > 0}
        onStep={find.step}
        onClose={find.close}
        testIds={{
          input: "calendar-find-input",
          count: "calendar-find-count",
          previous: "calendar-find-previous",
          next: "calendar-find-next",
          close: "calendar-find-close",
        }}
      />
      {searched && find.total === 0 ? (
        <div
          className="flex flex-wrap items-center gap-1 text-sm text-ink-muted"
          data-testid="calendar-find-none"
        >
          <span>{C.findNone(monthLabel)}</span>
          <Button variant="ghost" size="compact" onClick={onPreviousMonth}>
            {C.previous}
          </Button>
          <Button variant="ghost" size="compact" onClick={onNextMonth}>
            {C.next}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
