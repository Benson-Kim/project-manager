"use client";

import { actions, app, confirmDelete as confirmDeleteMsg, errors } from "@/lib/messages/common";
import { todoItems } from "@/lib/messages/todos";
import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type DragEvent,
  type PointerEvent,
  type PointerEvent as ReactPointerEvent,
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
  OPEN_AT_MINUTES,
  SLOT_MINUTES,
  edgeGrabbed,
  fromMinutes,
  minutesToPx,
  moveSlot,
  pxToMinutes,
  resizeSlot,
  retireHeld,
  shiftWindow,
  toMinutes,
  withHeld,
  type HeldEntry,
  type PlannerBlock as PlannerEntry,
  type Slot,
} from "../planner";
import { matchesTodoFilters } from "../calendar";
import type { TodoPlannerData } from "../queries/load-todo-planner";
import { slotProblem, slotProblemMessage } from "../schemas/todo-schedule";
import { CalendarModeSwitch } from "./calendar-mode-switch";
import { NonWorkingDaysButton } from "./non-working-days-button";
import { newButtonClass, stepClass, stepperClass, todayClass } from "./todo-calendar";
import {
  PlannerNewEntryForm,
  PlannerSelectedEntryForm,
  PlannerTodosSidebar,
} from "./todo-planner-forms";
import { PlannerDayGrid } from "./todo-planner-grid";
import {
  DRAG_TYPE,
  OPENING_PRESS_MS,
  draftAt,
  draftOf,
  draftSlot,
  headerField,
  hhmm,
  minuteAt,
  readDraft,
  toggleButton,
  type Draft,
  type Edit,
} from "./todo-planner-helpers";
import { TodoViewBar } from "./todo-view-bar";

const P = todoItems.planner;

type Outcome<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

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

type Pointer = { clientX: number; clientY: number; timeStamp: number };
type Live = { move: (e: Pointer) => void; up: (e: Pointer) => void; cancel: () => void };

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
  const { searchParams, update } = useListUrlState({ keepScroll: true });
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
  const gestureStopRef = useRef<(() => void) | null>(null);

  const drawing = newEntry !== null;

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = minutesToPx(OPEN_AT_MINUTES);
  }, []);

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

  useEffect(() => () => gestureStopRef.current?.(), []);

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
        setError(errors.INTERNAL);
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

  function show(todoItemId: number, edit: Partial<PlannerEntry>): number {
    const seq = (marks.current += 1);
    setSaved((all) => ({
      ...all,
      [todoItemId]: { edit: { ...all[todoItemId]?.edit, ...edit }, seq },
    }));
    return seq;
  }

  function carried(todoItemId: number, until: number) {
    setSaved((all) =>
      all[todoItemId] ? { ...all, [todoItemId]: { ...all[todoItemId], until } } : all,
    );
  }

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

  function openFrom(e: { timeStamp: number }, entry: PlannerEntry) {
    openedAt.current = e.timeStamp;
    select(entry);
  }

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
    if ("problem" in read) return setError(read.problem);
    if (!newEntry.title.trim()) return setError(P.titleRequired);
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
    if ("problem" in read) return setError(read.problem);
    const title = selectedDraft.title.trim();
    if (!title) return setError(P.titleRequired);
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
    if ("problem" in read) return setError(read.problem);
    const priorHeld = held[todo.todoItemId];
    hold({ ...todo, start: read.slot.start, end: read.slot.end });
    const restoreHeld = () => {
      if (priorHeld) setHeld((all) => ({ ...all, [todo.todoItemId]: priorHeld }));
      else release(todo.todoItemId);
    };
    if (!schedule(todo, read.slot, () => setPlaceId(""), restoreHeld)) restoreHeld();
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
        <PlannerNewEntryForm
          formRef={editor}
          days={days}
          draft={newEntry}
          pending={pending}
          onChange={setNewEntry}
          onSave={saveNewEntry}
          onCancel={() => setNewEntry(null)}
        />
      ) : null}

      {selected && selectedDraft ? (
        <PlannerSelectedEntryForm
          formRef={editor}
          titleRef={titleField}
          days={days}
          draft={selectedDraft}
          pending={pending}
          editable={editable(selected)}
          deletable={deletable(selected)}
          waiting={waiting(selected)}
          onChange={setSelectedDraft}
          onSave={saveSelected}
          onOpen={() => update({ id: String(selected.todoItemId) })}
          onUnschedule={unschedule}
          onDelete={() => setConfirmDelete(true)}
          onCancel={closeSelected}
        />
      ) : null}

      <div className="flex flex-col gap-3 lg:flex-row">
        <PlannerDayGrid
          days={days}
          today={data.today}
          canAdd={canAdd}
          shown={shown}
          sweep={sweep}
          newEntry={newEntry}
          drawn={drawn}
          selectedId={selectedId}
          scrollerRef={scroller}
          columnsRef={columns}
          editable={editable}
          waiting={waiting}
          statusClass={(status) => statusClass(status ?? null)}
          partOfOpening={partOfOpening}
          onSweepStart={onSweepStart}
          onSweepMove={onSweepMove}
          onSweepEnd={onSweepEnd}
          onSweepCancel={() => setSweep(null)}
          onDragOver={onDragOver}
          onDrop={onDrop}
          onEntryPointerDown={onPointerDown}
          onEntryCancelGesture={cancelGesture}
          onOpenFrom={openFrom}
          onSelect={select}
        />

        {panelOpen ? (
          <PlannerTodosSidebar
            search={data.search}
            unplaced={data.unplaced}
            canEdit={canEdit}
            days={days}
            placeId={placeId}
            placeDraft={placeDraft}
            pending={pending}
            onSearch={(value) => update({ find: value || null })}
            onPlaceIdChange={setPlaceId}
            onPlaceDraftChange={setPlaceDraft}
            onPlace={place}
          />
        ) : null}
      </div>

      {selected ? (
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title={confirmDeleteMsg.title(todoItems.entity, selected.title || app.untitled)}
          body={confirmDeleteMsg.body}
          confirmLabel={actions.delete}
          onConfirm={remove}
          pending={pending}
        />
      ) : null}
    </div>
  );
}
