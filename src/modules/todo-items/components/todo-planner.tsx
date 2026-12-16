"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
  type PointerEvent,
  type Ref,
} from "react";
import { useRouter } from "next/navigation";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Chevron } from "@/components/ui/chevron";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { useListValueClass } from "@/components/ui/lookup-lists";
import { canInProject } from "@/lib/auth/rbac";
import { notifySaved } from "@/lib/cross-window";
import { isCalendarDay } from "@/lib/day-input";
import { localWallClock } from "@/lib/local-time";
import { messages } from "@/lib/messages";
import { userNow } from "@/lib/not-past";
import {
  createPlannerEntryAction,
  deleteTodoItemAction,
  renameTodoItemAction,
  scheduleTodoItemAction,
  unscheduleTodoItemAction,
} from "../actions";
import {
  DAY_MINUTES,
  addDays,
  daySpan,
  edgeGrabbed,
  gripHeight,
  HOUR_PX,
  OPEN_AT_MINUTES,
  SLOT_MINUTES,
  fromMinutes,
  layoutDay,
  minutesToPx,
  moveSlot,
  pxToMinutes,
  resizeSlot,
  retireHeld,
  shiftWindow,
  slotTimes,
  toMinutes,
  typedSlot,
  withHeld,
  type HeldEntry,
  type Slot,
} from "../planner";
import { matchesTodoFilters } from "../calendar";
import { crowdedGroups, overlapBlockView } from "../overlaps";
import type { TodoPlannerData } from "../queries/load-todo-planner";
import { runsOvernight, slotProblem, slotProblemMessage } from "../schemas/todo-schedule";
import type { PlannerBlock as PlannerEntry } from "../planner";
import { CalendarModeSwitch } from "./calendar-mode-switch";
import { NonWorkingDaysButton } from "./non-working-days-button";
import { OverlapBadge, OverlapMoreChip } from "./overlap-parts";
import { TimeOffBadge } from "./time-off";
import { newButtonClass, stepClass, stepperClass, todayClass } from "./todo-calendar";
import { TodoViewBar } from "./todo-view-bar";

const P = messages.todoItems.planner;
const DRAG_TYPE = "application/x-planner-todo";
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const HOURS = Array.from({ length: 23 }, (_, i) => i + 1);
/** How long after a block opens a press on the grid still counts as part of opening it. */
const OPENING_PRESS_MS = 400;
const QUARTERS = Array.from({ length: DAY_MINUTES / SLOT_MINUTES }, (_, i) => i);
const navButton =
  "inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-line px-3 text-sm text-ink hover:bg-surface-raised disabled:opacity-50";
const accentButton =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-accent/40 bg-accent-soft px-3 text-sm font-medium text-accent disabled:opacity-50";
/** The planner header's day fields and its to-do panel toggle, in the bar's 32 px row. */
const headerField =
  "h-8 rounded-md border border-line bg-surface px-2 text-xs tabular-nums text-ink";
const toggleButton =
  "inline-flex h-8 items-center justify-center rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink transition-colors hover:bg-surface-raised";
const field = "min-h-11 rounded-md border border-line bg-surface px-2 text-sm text-ink";
const labelClass = "flex flex-col gap-1 text-xs text-ink-muted";
const columnsClass = "grid grid-cols-[3.5rem_repeat(3,minmax(0,1fr))]";

type Outcome<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

interface Draft {
  day: string;
  start: string;
  end: string;
}

/** A block as the forms hold it: its slot typed as a day and two times, and its title. */
type Edit = Draft & { title: string };

/** An edit a block keeps showing until the data carries it; `until` is the version that does. */
interface Pending {
  edit: Partial<PlannerEntry>;
  until?: number;
  seq: number;
}

interface Gesture {
  entry: PlannerEntry;
  mode: "move" | "resize";
  /** The day column pressed: an overnight block's second part is a day after its start. */
  day: string;
  x: number;
  y: number;
  moved: boolean;
}

function hhmm(day: string, minutes: number): string {
  return fromMinutes(day, minutes).slice(11, 16);
}

function draftAt(day: string, minutes: number): Draft {
  return { day, start: hhmm(day, minutes), end: hhmm(day, Math.min(minutes + 60, DAY_MINUTES)) };
}

type Pointer = { clientX: number; clientY: number; timeStamp: number };
type Live = { move: (e: Pointer) => void; up: (e: Pointer) => void; cancel: () => void };

function draftOf(entry: PlannerEntry): Edit {
  return {
    title: entry.title,
    day: entry.start.slice(0, 10),
    start: entry.start.slice(11, 16),
    end: entry.end.slice(11, 16),
  };
}

/** The slot a draft stands for, so one being typed shows on the day or days it covers. */
function draftSlot(draft: Draft): Slot | null {
  if (!TIME.test(draft.start) || !TIME.test(draft.end)) return null;
  const { start, end } = typedSlot(draft.day, draft.start, draft.end);
  return end > start ? { start, end } : null;
}

function readDraft(draft: Draft, startWas?: string): { slot: Slot } | { problem: string } {
  if (!TIME.test(draft.start) || !TIME.test(draft.end)) return { problem: P.timeFormat };
  const slot = typedSlot(draft.day, draft.start, draft.end, { now: userNow(null), startWas });
  return slot.problem ? { problem: slotProblemMessage(slot.problem, slot.start) } : { slot };
}

function minuteAt(clientY: number, column: HTMLElement): number {
  const minutes = pxToMinutes(clientY - column.getBoundingClientRect().top);
  const slot = Math.floor(minutes / SLOT_MINUTES) * SLOT_MINUTES;
  return Math.min(Math.max(slot, 0), DAY_MINUTES - SLOT_MINUTES);
}

function TitleField({
  value,
  onChange,
  disabled,
  inputRef,
}: {
  value: string;
  onChange: (title: string) => void;
  disabled?: boolean;
  inputRef?: Ref<HTMLInputElement>;
}) {
  return (
    <label className={`${labelClass} min-w-48 flex-1`}>
      {P.title}
      <input
        ref={inputRef}
        className={field}
        value={value}
        maxLength={255}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function SlotFields({
  days,
  draft,
  onChange,
}: {
  days: string[];
  draft: Draft;
  onChange: (draft: Draft) => void;
}) {
  const dayId = useId();
  const slot = draftSlot(draft);
  const overnight = slot && runsOvernight(slot) ? slot : null;
  const time = (key: "start" | "end") => (
    <label className={labelClass}>
      {P[key]}
      <input
        className={`${field} w-20 tabular-nums`}
        value={draft[key]}
        inputMode="numeric"
        maxLength={5}
        pattern="([01][0-9]|2[0-3]):[0-5][0-9]"
        title={P.timeFormat}
        onChange={(e) => onChange({ ...draft, [key]: e.target.value })}
      />
    </label>
  );
  return (
    <>
      <div className={labelClass}>
        <label htmlFor={dayId}>{P.day}</label>
        <select
          id={dayId}
          className={field}
          value={draft.day}
          onChange={(e) => onChange({ ...draft, day: e.target.value })}
        >
          {days.includes(draft.day) ? null : <option value={draft.day}>{draft.day}</option>}
          {days.map((day) => (
            <option key={day} value={day}>
              {day}
            </option>
          ))}
        </select>
      </div>
      {time("start")}
      {time("end")}
      {overnight ? (
        <p role="status" data-testid="planner-overnight" className="w-full text-xs text-ink-muted">
          {P.endsNextDay(overnight.end.slice(11, 16), overnight.end.slice(0, 10))}
        </p>
      ) : null}
    </>
  );
}

export function TodoPlanner({
  data,
  projectId,
  canAdd = false,
  canEdit = false,
  canDelete = false,
  canSetHoliday = false,
  switchable = true,
  projectFilterOptions,
}: {
  data: TodoPlannerData;
  projectId: number | null;
  canAdd?: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
  canSetHoliday?: boolean;
  switchable?: boolean;
  /** /todo's project filter; omitted on a project page. */
  projectFilterOptions?: readonly { id: number; name: string }[];
}) {
  const router = useRouter();
  const { searchParams, update } = useListUrlState();
  const filters = {
    q: searchParams.get("q"),
    status: searchParams.get("status"),
    priority: searchParams.get("priority"),
  };
  const statusClass = useListValueClass("todo-item.status");
  const { days } = data.window;
  const firstDay = days.includes(data.today) ? data.today : days[0];
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [newEntry, setNewEntry] = useState<Edit | null>(null);
  const [sweep, setSweep] = useState<{ day: string; from: number; to: number } | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selectedIdRef = useRef<number | null>(null);
  const [selectedDraft, setSelectedDraft] = useState<Edit | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [placeId, setPlaceId] = useState("");
  const placeSelectId = useId();
  const [placeDraft, setPlaceDraft] = useState<Draft>(() => draftAt(firstDay, 9 * 60));
  const [saved, setSaved] = useState<Record<number, Pending>>({});
  const [preview, setPreview] = useState<{ id: number; slot: Slot } | null>(null);
  const [held, setHeld] = useState<Record<number, HeldEntry<PlannerEntry>>>({});
  const versions = useRef(new Map<number, number>());
  const saving = useRef(new Map<number, Promise<unknown>>());
  const gesture = useRef<Gesture | null>(null);
  const live = useRef<Live | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const editor = useRef<HTMLFormElement>(null);
  const opening = useRef(false);
  const openedAt = useRef<number | null>(null);
  const marks = useRef(0);
  const columns = useRef<(HTMLDivElement | null)[]>([]);

  /** A block is being drawn, so its small form is brought into view the moment it opens. */
  const drawing = newEntry !== null;

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = minutesToPx(OPEN_AT_MINUTES);
  }, []);

  /** A double click opened a block: bring its small form into view and wait in its title. */
  useEffect(() => {
    if (!opening.current) return;
    opening.current = false;
    editor.current?.scrollIntoView({ block: "center" });
    titleField.current?.focus();
    titleField.current?.select();
  });

  useEffect(() => {
    if (drawing) editor.current?.scrollIntoView({ block: "center" });
  }, [drawing]);

  // A block is let go the moment the server's own lists come back carrying it, and every block
  // is let go when the grid moves to another project: each was put there under the project just
  // left. Both are read as they arrive, so nothing is drawn from the stale set first.
  // The whole filter makes the scope, not the project id alone: "every project" and "no project"
  // are both a null id, and a block held under one does not belong on the other.
  const scope = `${projectId ?? ""}|${searchParams.get("project") ?? ""}`;
  const [listsRead, setListsRead] = useState(data);
  const [scopeRead, setScopeRead] = useState(scope);
  if (listsRead !== data || scopeRead !== scope) {
    const scopeChanged = scopeRead !== scope;
    setListsRead(data);
    setScopeRead(scope);
    setHeld((all) => retireHeld(data.entries, data.unplaced, all, { scopeChanged }));
  }

  const shown = withHeld(data.entries, data.unplaced, Object.values(held))
    .map((entry) => {
      if (entry.occursAt) return entry;
      if (preview?.id === entry.todoItemId) return { ...entry, ...preview.slot };
      const mark = saved[entry.todoItemId];
      return mark && (mark.until === undefined || entry.rowVer < mark.until)
        ? { ...entry, ...mark.edit }
        : entry;
    })
    // The bar's search, status and priority, as the list, board and month apply them.
    .filter((entry) => matchesTodoFilters(entry, filters));
  const selected = shown.find((entry) => entry.todoItemId === selectedId) ?? null;
  const drawn = newEntry ? draftSlot(newEntry) : null;
  const editable = (entry: PlannerEntry) =>
    !entry.occursAt && canEdit && canInProject(entry.actorAccess, "todo-items:update");
  const deletable = (entry: PlannerEntry) =>
    !entry.occursAt && canDelete && canInProject(entry.actorAccess, "todo-items:delete");
  const waiting = ({ todoItemId }: { todoItemId: number }) =>
    held[todoItemId] !== undefined &&
    held[todoItemId].until === undefined &&
    !data.entries.some((entry) => entry.todoItemId === todoItemId);

  /** Keep a block on the grid until the server's entries carry it; `until` is its saved version. */
  function hold(entry: PlannerEntry, until?: number): PlannerEntry {
    setHeld((all) => ({ ...all, [entry.todoItemId]: { entry, until } }));
    return entry;
  }

  function release(todoItemId: number) {
    setHeld((all) => {
      if (!all[todoItemId]) return all;
      const next = { ...all };
      delete next[todoItemId];
      return next;
    });
  }

  function run<T>(work: () => Promise<Outcome<T>>, undo?: () => void, done?: (data: T) => void) {
    startTransition(async () => {
      let result: Outcome<T>;
      try {
        result = await work();
      } catch {
        undo?.();
        setError(messages.errors.INTERNAL);
        return;
      }
      if (result.ok) {
        setError(null);
        done?.(result.data);
        notifySaved();
        router.refresh();
        return;
      }
      undo?.();
      setError(result.error.message);
      if (result.error.code === "CONFLICT" || result.error.code === "VALIDATION") router.refresh();
    });
  }

  function latest(todoItemId: number, rowVer: number) {
    return Math.max(rowVer, versions.current.get(todoItemId) ?? 0);
  }

  /** Show an edit on its block from the moment it is sent, and say which save it belongs to. */
  function show(todoItemId: number, edit: Partial<PlannerEntry>): number {
    const seq = (marks.current += 1);
    setSaved((all) => ({
      ...all,
      [todoItemId]: { edit: { ...all[todoItemId]?.edit, ...edit }, seq },
    }));
    return seq;
  }

  /** The save landed: the block keeps showing the edit until the data reaches that version. */
  function carried(todoItemId: number, until: number) {
    setSaved((all) =>
      all[todoItemId] ? { ...all, [todoItemId]: { ...all[todoItemId], until } } : all,
    );
  }

  /** Drop an edit the server refused, unless a later one has already taken its place. */
  function forget(todoItemId: number, seq: number) {
    setSaved((all) => {
      if (all[todoItemId]?.seq !== seq) return all;
      const next = { ...all };
      delete next[todoItemId];
      return next;
    });
  }

  function schedule(
    todo: { todoItemId: number; rowVer: number; start?: string },
    slot: Slot,
    done?: () => void,
    refused?: () => void,
  ): boolean {
    const { todoItemId, rowVer } = todo;
    const startWas = waiting(todo) ? undefined : todo.start;
    const problem = slotProblem(slot.start, slot.end, { now: userNow(null), startWas });
    if (problem) {
      setError(slotProblemMessage(problem, slot.start));
      refused?.();
      return false;
    }
    const mark: Slot = { start: slot.start, end: slot.end };
    const seq = show(todoItemId, mark);
    const priorHeld = held[todoItemId];
    setHeld((all) =>
      all[todoItemId]
        ? {
            ...all,
            [todoItemId]: { ...all[todoItemId], entry: { ...all[todoItemId].entry, ...mark } },
          }
        : all,
    );
    const priorSlot =
      selectedId === todoItemId && selectedDraft
        ? { day: selectedDraft.day, start: selectedDraft.start, end: selectedDraft.end }
        : null;
    if (selectedId === todoItemId) {
      const slotDay = slot.start.slice(0, 10);
      setSelectedDraft((current) =>
        current
          ? {
              ...current,
              day: slotDay,
              start: hhmm(slotDay, toMinutes(slot.start, slotDay)),
              end: hhmm(slotDay, toMinutes(slot.end, slotDay)),
            }
          : current,
      );
    }
    const save = (saving.current.get(todoItemId) ?? Promise.resolve()).then(async () => {
      const result = await scheduleTodoItemAction({
        todoItemId,
        rowVer: latest(todoItemId, rowVer),
        start: slot.start,
        end: slot.end,
        startWas,
        localNow: localWallClock(),
      });
      if (result.ok) {
        versions.current.set(todoItemId, result.data.rowVer);
        carried(todoItemId, result.data.rowVer);
        setHeld((all) =>
          all[todoItemId] && all[todoItemId].until === undefined
            ? { ...all, [todoItemId]: { ...all[todoItemId], until: result.data.rowVer } }
            : all,
        );
      }
      return result;
    });
    saving.current.set(
      todoItemId,
      save.catch(() => undefined),
    );
    run(
      () => save,
      () => {
        forget(todoItemId, seq);
        if (priorHeld) {
          setHeld((all) => (all[todoItemId] ? { ...all, [todoItemId]: priorHeld } : all));
        }
        if (priorSlot) {
          setSelectedDraft((current) =>
            selectedIdRef.current === todoItemId && current
              ? { ...current, ...priorSlot }
              : current,
          );
        }
        refused?.();
      },
      done,
    );
    return true;
  }

  /** Retitle the to-do a block stands for; the block shows the new title straight away. */
  function rename(entry: PlannerEntry, title: string) {
    const { todoItemId } = entry;
    const seq = show(todoItemId, { title });
    const save = (saving.current.get(todoItemId) ?? Promise.resolve()).then(async () => {
      const result = await renameTodoItemAction({
        todoItemId,
        title,
        rowVer: latest(todoItemId, entry.rowVer),
      });
      if (result.ok) {
        versions.current.set(todoItemId, result.data.rowVer);
        carried(todoItemId, result.data.rowVer);
      }
      return result;
    });
    saving.current.set(
      todoItemId,
      save.catch(() => undefined),
    );
    run(
      () => save,
      () => forget(todoItemId, seq),
    );
  }

  function select(entry: PlannerEntry) {
    if (selected && selected.todoItemId !== entry.todoItemId && waiting(selected)) {
      release(selected.todoItemId);
    }
    setNewEntry(null);
    setSelectedId(entry.todoItemId);
    setSelectedDraft(draftOf(entry));
    opening.current = true;
  }

  /**
   * Opens a block from a press, remembering when. The block's form pushes the grid down, so the
   * second press of a double click lands on the grid; this is how the grid knows that press
   * belongs to the block above it and not to a new block being drawn.
   */
  function openFrom(e: { timeStamp: number }, entry: PlannerEntry) {
    openedAt.current = e.timeStamp;
    select(entry);
  }

  /** True while a press still belongs to the block just opened, not to the grid under it. */
  function partOfOpening(e: { timeStamp: number }): boolean {
    return openedAt.current !== null && e.timeStamp - openedAt.current < OPENING_PRESS_MS;
  }

  function dayAt(x: number, fallback: string): string {
    const index = columns.current.findIndex((column) => {
      const rect = column?.getBoundingClientRect();
      return rect ? x >= rect.left && x < rect.right : false;
    });
    return index === -1 ? fallback : days[index];
  }

  function gestureSlot(g: Gesture, e: Pointer): Slot {
    const day = g.entry.start.slice(0, 10);
    const delta = pxToMinutes(e.clientY - g.y);
    return g.mode === "resize"
      ? resizeSlot(g.entry, toMinutes(g.entry.end, day) + delta)
      : moveSlot(
          g.entry,
          addDays(day, days.indexOf(dayAt(e.clientX, g.day)) - days.indexOf(g.day)),
          toMinutes(g.entry.start, day) + delta,
        );
  }

  function onPointerDown(
    e: PointerEvent<HTMLElement>,
    entry: PlannerEntry,
    mode: Gesture["mode"],
    day: string,
  ) {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (!editable(entry)) {
      openFrom(e, entry);
      return;
    }
    beginGesture(e, entry, mode, day);
  }

  const gestureStopRef = useRef<(() => void) | null>(null);
  useEffect(() => () => gestureStopRef.current?.(), []);

  function beginGesture(
    e: PointerEvent<HTMLElement>,
    entry: PlannerEntry,
    mode: Gesture["mode"],
    day: string,
  ) {
    gestureStopRef.current?.();
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current = { entry, mode, day, x: e.clientX, y: e.clientY, moved: false };
    const move = (ev: Pointer) => live.current?.move(ev);
    const up = (ev: Pointer) => {
      stop();
      live.current?.up(ev);
    };
    const cancel = () => {
      stop();
      live.current?.cancel();
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      if (gestureStopRef.current === stop) gestureStopRef.current = null;
    };
    gestureStopRef.current = stop;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
  }

  function onPointerMove(e: Pointer) {
    const g = gesture.current;
    if (!g) return;
    if (!g.moved && Math.abs(e.clientX - g.x) < 4 && Math.abs(e.clientY - g.y) < 4) return;
    g.moved = true;
    setPreview({ id: g.entry.todoItemId, slot: gestureSlot(g, e) });
  }

  function onPointerUp(e: Pointer) {
    const g = gesture.current;
    gesture.current = null;
    setPreview(null);
    if (!g) return;
    if (!g.moved) {
      openFrom(e, g.entry);
      return;
    }
    const slot = gestureSlot(g, e);
    if (slot.start !== g.entry.start || slot.end !== g.entry.end) {
      schedule(g.entry, slot);
    }
  }

  function cancelGesture() {
    gesture.current = null;
    setPreview(null);
  }

  useEffect(() => {
    live.current = { move: onPointerMove, up: onPointerUp, cancel: cancelGesture };
  });

  function onSweepStart(e: ReactPointerEvent<HTMLDivElement>, day: string) {
    if (e.button !== 0 || e.target !== e.currentTarget) return;
    if (partOfOpening(e)) return;
    const column = e.currentTarget.getBoundingClientRect();
    const grabbed = edgeGrabbed(shown, day, pxToMinutes(e.clientY - column.top));
    if (grabbed && editable(grabbed)) {
      beginGesture(e, grabbed, "resize", day);
      return;
    }
    if (!canAdd) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const at = minuteAt(e.clientY, e.currentTarget);
    setSweep({ day, from: at, to: at });
  }

  function onSweepMove(e: ReactPointerEvent<HTMLDivElement>, day: string) {
    if (sweep?.day !== day) return;
    const to = minuteAt(e.clientY, e.currentTarget);
    if (to !== sweep.to) setSweep({ ...sweep, to });
  }

  function onSweepEnd(day: string) {
    if (sweep?.day !== day) return;
    setSweep(null);
    if (selected && waiting(selected)) release(selected.todoItemId);
    setSelectedId(null);
    const { from, to } = sweep;
    const draft =
      from === to
        ? draftAt(day, from)
        : {
            day,
            start: hhmm(day, Math.min(from, to)),
            end: hhmm(day, Math.max(from, to) + SLOT_MINUTES),
          };
    setNewEntry({ ...draft, title: "" });
  }

  function onDragOver(e: DragEvent<HTMLDivElement>) {
    if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  }

  function onDrop(e: DragEvent<HTMLDivElement>, day: string) {
    const id = Number(e.dataTransfer.getData(DRAG_TYPE));
    const todo = data.unplaced.find((item) => item.todoItemId === id);
    if (!todo) return;
    e.preventDefault();
    const start = minuteAt(e.clientY, e.currentTarget);
    const slot = {
      start: fromMinutes(day, start),
      end: fromMinutes(day, Math.min(start + 60, DAY_MINUTES)),
    };
    const entry = hold({ ...todo, start: slot.start, end: slot.end });
    if (!schedule(todo, slot, undefined, () => select(entry))) select(entry);
  }

  function saveNewEntry() {
    if (!newEntry) return;
    const read = readDraft(newEntry);
    if ("problem" in read) {
      setError(read.problem);
      return;
    }
    if (!newEntry.title.trim()) {
      setError(P.titleRequired);
      return;
    }
    const input = {
      title: newEntry.title,
      projectId,
      start: read.slot.start,
      end: read.slot.end,
      localNow: localWallClock(),
    };
    run(
      () => createPlannerEntryAction(input),
      undefined,
      (created) => select(hold(created, created.rowVer)),
    );
  }

  function saveSelected() {
    if (!selected || !selectedDraft) return;
    const read = readDraft(selectedDraft, waiting(selected) ? undefined : selected.start);
    if ("problem" in read) {
      setError(read.problem);
      return;
    }
    const title = selectedDraft.title.trim();
    if (!title) {
      setError(P.titleRequired);
      return;
    }
    const retitled = title !== selected.title;
    const moved = read.slot.start !== selected.start || read.slot.end !== selected.end;
    if (retitled) rename(selected, title);
    if (moved) schedule(selected, read.slot);
    if (!retitled && !moved) setError(null);
  }

  function place() {
    const todo = data.unplaced.find((item) => String(item.todoItemId) === placeId);
    if (!todo) return;
    const read = readDraft(placeDraft);
    if ("problem" in read) {
      setError(read.problem);
      return;
    }
    const priorHeld = held[todo.todoItemId];
    hold({ ...todo, start: read.slot.start, end: read.slot.end });
    const restoreHeld = () => {
      if (priorHeld) setHeld((all) => ({ ...all, [todo.todoItemId]: priorHeld }));
      else release(todo.todoItemId);
    };
    if (!schedule(todo, read.slot, () => setPlaceId(""), restoreHeld)) {
      restoreHeld();
    }
  }

  function closeSelected() {
    if (selected && waiting(selected)) {
      release(selected.todoItemId);
      setError(null);
    }
    setSelectedId(null);
  }

  function unschedule() {
    if (!selected) return;
    const input = {
      todoItemId: selected.todoItemId,
      rowVer: latest(selected.todoItemId, selected.rowVer),
    };
    run(
      () => unscheduleTodoItemAction(input),
      undefined,
      () => setSelectedId(null),
    );
  }

  function remove() {
    if (!selected) return;
    const input = {
      todoItemId: selected.todoItemId,
      rowVer: latest(selected.todoItemId, selected.rowVer),
    };
    run(
      () => deleteTodoItemAction(input),
      undefined,
      () => {
        setConfirmDelete(false);
        release(input.todoItemId);
        setSelectedId(null);
      },
    );
  }

  return (
    <div className="flex flex-col gap-3" data-testid="todo-planner">
      <TodoViewBar
        view="calendar"
        projectFilterOptions={projectFilterOptions}
        switchable={switchable}
        more={
          canAdd ? (
            <NonWorkingDaysButton
              asMenuItem
              testId="planner-days-off"
              month={firstDay.slice(0, 7)}
              canSetHoliday={canSetHoliday}
            />
          ) : null
        }
      />
      <div
        className="flex flex-wrap items-center justify-between gap-2"
        data-testid="planner-header"
      >
        <div className="flex flex-wrap items-center gap-2">
          <div className={stepperClass}>
            <button
              type="button"
              className={stepClass}
              aria-label={P.previous}
              data-testid="planner-previous"
              onClick={() => update({ days: shiftWindow(data.window.from, -1) })}
            >
              <Chevron direction="left" size={16} />
            </button>
            <button
              type="button"
              className={todayClass}
              data-testid="planner-today"
              onClick={() => update({ days: null })}
            >
              {P.today}
            </button>
            <button
              type="button"
              className={stepClass}
              aria-label={P.next}
              data-testid="planner-next"
              onClick={() => update({ days: shiftWindow(data.window.from, 1) })}
            >
              <Chevron direction="right" size={16} />
            </button>
          </div>
          <input
            type="date"
            aria-label={P.goToDay}
            data-testid="planner-from"
            key={data.window.from}
            defaultValue={data.window.from}
            onChange={(event) => {
              const next = event.target.value;
              if (isCalendarDay(next)) update({ days: next });
            }}
            className={`${headerField} font-semibold`}
          />
          <span aria-hidden className="text-sm text-ink-muted">
            –
          </span>
          <input
            type="date"
            aria-label={P.lastDay}
            data-testid="planner-to"
            key={data.window.to}
            defaultValue={data.window.to}
            disabled
            className={`${headerField} text-ink-muted`}
          />
          <span aria-live="polite" data-testid="planner-range" className="sr-only">
            {data.window.from} – {data.window.to}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <CalendarModeSwitch mode="planner" day={data.window.from} />
          <button
            type="button"
            className={toggleButton}
            aria-expanded={panelOpen}
            aria-controls="planner-todos"
            data-testid="planner-toggle-todos"
            onClick={() => setPanelOpen((open) => !open)}
          >
            {panelOpen ? P.hideTodos : P.showTodos}
          </button>
          {canAdd ? (
            <button
              type="button"
              className={newButtonClass}
              data-testid="planner-new-entry"
              onClick={() => {
                setSelectedId(null);
                setNewEntry({ ...draftAt(firstDay, 9 * 60), title: "" });
              }}
            >
              {P.newEntry}
            </button>
          ) : null}
        </div>
      </div>

      {error ? (
        <p role="alert" data-testid="planner-error" className="text-sm text-danger">
          {error}
        </p>
      ) : null}

      {newEntry ? (
        <form
          ref={editor}
          data-testid="planner-entry-form"
          className="flex flex-wrap items-end gap-2 rounded-md border border-line p-3"
          onSubmit={(e) => {
            e.preventDefault();
            saveNewEntry();
          }}
        >
          <TitleField
            value={newEntry.title}
            onChange={(title) => setNewEntry({ ...newEntry, title })}
          />
          <SlotFields
            days={days}
            draft={newEntry}
            onChange={(d) => setNewEntry({ ...newEntry, ...d })}
          />
          <button type="submit" className={accentButton} disabled={pending}>
            {P.save}
          </button>
          <button type="button" className={navButton} onClick={() => setNewEntry(null)}>
            {P.cancel}
          </button>
        </form>
      ) : null}

      {selected && selectedDraft ? (
        <form
          ref={editor}
          data-testid="planner-selected"
          className="flex flex-wrap items-end gap-2 rounded-md border border-line p-3"
          onSubmit={(e) => {
            e.preventDefault();
            saveSelected();
          }}
        >
          <TitleField
            value={selectedDraft.title}
            onChange={(title) => setSelectedDraft({ ...selectedDraft, title })}
            disabled={!editable(selected)}
            inputRef={titleField}
          />
          {waiting(selected) ? (
            <p data-testid="planner-held-hint" className="w-full text-xs text-ink-muted">
              {P.heldHint}
            </p>
          ) : null}
          <SlotFields
            days={days}
            draft={selectedDraft}
            onChange={(d) => setSelectedDraft({ ...selectedDraft, ...d })}
          />
          <button type="submit" className={accentButton} disabled={pending || !editable(selected)}>
            {P.save}
          </button>
          <button
            type="button"
            className={navButton}
            onClick={() => update({ id: String(selected.todoItemId) })}
          >
            {P.open}
          </button>
          {waiting(selected) ? null : (
            <button
              type="button"
              className={navButton}
              disabled={pending || !editable(selected)}
              onClick={unschedule}
            >
              {P.unschedule}
            </button>
          )}
          {deletable(selected) ? (
            <button
              type="button"
              className={navButton}
              disabled={pending}
              onClick={() => setConfirmDelete(true)}
            >
              {messages.actions.delete}
            </button>
          ) : null}
          <button type="button" className={navButton} onClick={closeSelected}>
            {P.cancel}
          </button>
        </form>
      ) : null}

      <div className="flex flex-col gap-3 lg:flex-row">
        <div className="min-w-0 flex-1 overflow-x-auto rounded-md border border-line">
          <div className="min-w-[36rem]">
            <div className={`${columnsClass} border-b border-line`}>
              <span />
              {days.map((day) => (
                <div
                  key={day}
                  aria-current={day === data.today ? "date" : undefined}
                  className={`border-l border-line px-2 py-2 text-center text-sm font-semibold tabular-nums ${
                    day === data.today ? "text-accent" : "text-ink"
                  }`}
                >
                  {day}
                </div>
              ))}
            </div>
            <div
              ref={scroller}
              role="region"
              aria-label={P.name}
              tabIndex={0}
              data-testid="planner-scroll"
              className="h-[32rem] overflow-y-auto"
              onMouseDown={(e) => {
                // Keep the cursor in the open block's title: this press is the rest of the
                // double click that opened it, and the grid only came under it meanwhile.
                if (partOfOpening(e)) e.preventDefault();
              }}
            >
              <div className={columnsClass} style={{ height: minutesToPx(DAY_MINUTES) }}>
                <div className="relative">
                  {HOURS.map((hour) => (
                    <span
                      key={hour}
                      className="absolute right-2 -translate-y-1/2 text-xs tabular-nums text-ink-muted"
                      style={{ top: hour * HOUR_PX }}
                    >
                      {`${String(hour).padStart(2, "0")}:00`}
                    </span>
                  ))}
                </div>
                {days.map((day, index) => {
                  const drawnSpan = drawn ? daySpan(drawn, day) : null;
                  return (
                    <div
                      key={day}
                      ref={(column) => {
                        columns.current[index] = column;
                      }}
                      data-testid={`planner-day-${day}`}
                      className={`relative border-l border-line ${canAdd ? "cursor-cell" : ""}`}
                      onPointerDown={(e) => onSweepStart(e, day)}
                      onPointerMove={(e) => onSweepMove(e, day)}
                      onPointerUp={() => onSweepEnd(day)}
                      onPointerCancel={() => setSweep(null)}
                      onDragOver={onDragOver}
                      onDrop={(e) => onDrop(e, day)}
                    >
                      {sweep?.day === day ? (
                        <div
                          aria-hidden
                          data-testid="planner-sweep"
                          className="pointer-events-none absolute inset-x-1 z-10 rounded-md border border-accent bg-accent-soft/70"
                          style={{
                            top: minutesToPx(Math.min(sweep.from, sweep.to)),
                            height: minutesToPx(Math.abs(sweep.to - sweep.from) + SLOT_MINUTES),
                          }}
                        />
                      ) : null}
                      {newEntry && drawnSpan ? (
                        <div
                          aria-hidden
                          data-testid="planner-pending"
                          className="pointer-events-none absolute inset-x-1 z-10 overflow-hidden rounded-md border border-dashed border-accent bg-accent-soft/70 px-1.5 py-0.5 text-xs text-accent-strong"
                          style={{
                            top: minutesToPx(drawnSpan.top),
                            height: Math.max(minutesToPx(drawnSpan.bottom - drawnSpan.top), 16),
                          }}
                        >
                          <span className="block truncate font-medium">
                            {newEntry.title.trim() || P.newEntry}
                          </span>
                          <span className="block tabular-nums">
                            {newEntry.start}-{newEntry.end}
                          </span>
                        </div>
                      ) : null}
                      {QUARTERS.map((quarter) => (
                        <div
                          key={quarter}
                          aria-hidden
                          className={`pointer-events-none absolute inset-x-0 border-t ${
                            quarter % 4 === 0 ? "border-line" : "border-dashed border-line/40"
                          }`}
                          style={{ top: (quarter * HOUR_PX) / 4 }}
                        />
                      ))}
                      {layoutDay(shown, day).map((placed) => {
                        const { entry, top, bottom, column, ends } = placed;
                        const view = overlapBlockView(placed, entry.title);
                        if (!view.shown) return null;
                        const count = view.columns;
                        return (
                          <div
                            key={
                              entry.occursAt
                                ? `${entry.todoItemId}@${entry.occursAt}`
                                : entry.todoItemId
                            }
                            role="button"
                            tabIndex={0}
                            aria-pressed={selectedId === entry.todoItemId}
                            aria-label={view.label}
                            title={view.label}
                            data-testid="planner-entry"
                            data-todo-id={entry.todoItemId}
                            data-status={entry.status ?? ""}
                            data-held={waiting(entry) ? "true" : undefined}
                            data-overlap={view.badge ?? undefined}
                            className={`absolute ${editable(entry) ? "cursor-grab" : "cursor-pointer"} touch-none select-none overflow-hidden rounded-md border px-1.5 py-0.5 text-xs ${view.tone ?? statusClass(entry.status)} ${
                              waiting(entry) ? "border-dashed" : ""
                            } ${selectedId === entry.todoItemId ? "ring-2 ring-accent" : ""}`}
                            style={{
                              top: minutesToPx(top),
                              height: Math.max(minutesToPx(bottom - top), 16),
                              left: `calc(${(column / count) * 100}% + 2px)`,
                              width: `calc(${100 / count}% - 4px)`,
                            }}
                            onPointerDown={(e) => onPointerDown(e, entry, "move", day)}
                            onPointerCancel={cancelGesture}
                            onDoubleClick={(e) => openFrom(e, entry)}
                            onKeyDown={(e) => {
                              if (e.key !== "Enter" && e.key !== " ") return;
                              e.preventDefault();
                              select(entry);
                            }}
                          >
                            <OverlapBadge badge={view.badge} />
                            {view.narrow ? (
                              <span className="block truncate tabular-nums">
                                {entry.start.slice(11, 16)}
                              </span>
                            ) : (
                              <>
                                <span className="block truncate font-medium">{entry.title}</span>
                                <TimeOffBadge
                                  personId={entry.assigneePersonId}
                                  day={day}
                                  className="text-[0.65rem]"
                                />
                                <span className="block tabular-nums">{slotTimes(entry)}</span>
                              </>
                            )}
                            {editable(entry) && ends ? (
                              <span
                                aria-hidden
                                title={P.resize}
                                data-testid="planner-entry-resize"
                                className="absolute inset-x-0 bottom-0 cursor-ns-resize rounded-b-md hover:bg-ink/15"
                                style={{
                                  height: gripHeight(Math.max(minutesToPx(bottom - top), 16)),
                                }}
                                onPointerDown={(e) => onPointerDown(e, entry, "resize", day)}
                              />
                            ) : null}
                          </div>
                        );
                      })}
                      {crowdedGroups(layoutDay(shown, day)).map((group) => (
                        <OverlapMoreChip
                          key={group.group}
                          hidden={group.hidden}
                          style={{ top: minutesToPx(group.top) }}
                          items={group.entries.map(({ entry }) => ({
                            key: entry.occursAt
                              ? `${entry.todoItemId}@${entry.occursAt}`
                              : String(entry.todoItemId),
                            label: `${entry.title} ${slotTimes(entry)}`,
                            onSelect: () => select(entry),
                          }))}
                        />
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {panelOpen ? (
          <aside
            id="planner-todos"
            data-testid="planner-todos"
            className="flex w-full flex-col gap-2 rounded-md border border-line p-3 lg:w-72"
          >
            <h2 className="text-sm font-semibold text-ink">{P.todos}</h2>
            <form
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                const value = String(new FormData(e.currentTarget).get("find") ?? "").trim();
                update({ find: value || null });
              }}
            >
              <input
                type="search"
                name="find"
                defaultValue={data.search}
                aria-label={P.findTodos}
                placeholder={P.findTodos}
                data-testid="planner-find"
                className="min-h-11 w-full rounded-md border border-line bg-surface px-2 text-sm text-ink"
              />
            </form>
            {data.unplaced.length === 0 ? (
              <p className="text-sm text-ink-muted">{P.noTodos}</p>
            ) : (
              <>
                <p className="text-xs text-ink-muted">{P.dragHint}</p>
                <ul
                  aria-label={P.todos}
                  tabIndex={0}
                  className="flex max-h-64 flex-col gap-1 overflow-y-auto"
                >
                  {data.unplaced.map((todo) => (
                    <li
                      key={todo.todoItemId}
                      draggable={canEdit}
                      data-testid="planner-todo"
                      className="cursor-grab rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-ink"
                      onDragStart={(e) => {
                        e.dataTransfer.setData(DRAG_TYPE, String(todo.todoItemId));
                        e.dataTransfer.effectAllowed = "move";
                      }}
                    >
                      <span className="block truncate">{todo.title}</span>
                      {todo.projectName ? (
                        <span className="block truncate text-xs text-ink-muted">
                          {todo.projectName}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
                <form
                  data-testid="planner-place"
                  className="flex flex-wrap items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    place();
                  }}
                >
                  <div className={`${labelClass} w-full`}>
                    <label htmlFor={placeSelectId}>{P.todos}</label>
                    <select
                      id={placeSelectId}
                      className={field}
                      value={placeId}
                      onChange={(e) => setPlaceId(e.target.value)}
                    >
                      <option value="" />
                      {data.unplaced.map((todo) => (
                        <option key={todo.todoItemId} value={todo.todoItemId}>
                          {todo.title}
                        </option>
                      ))}
                    </select>
                  </div>
                  <SlotFields days={days} draft={placeDraft} onChange={setPlaceDraft} />
                  <button
                    type="submit"
                    className={accentButton}
                    disabled={pending || !placeId || !canEdit}
                  >
                    {P.schedule}
                  </button>
                </form>
              </>
            )}
          </aside>
        ) : null}
      </div>

      {selected ? (
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title={messages.confirmDelete.title(
            messages.todoItems.entity,
            selected.title || messages.app.untitled,
          )}
          body={messages.confirmDelete.body}
          confirmLabel={messages.actions.delete}
          onConfirm={remove}
          pending={pending}
        />
      ) : null}
    </div>
  );
}
