"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import { Field } from "@/components/ui/form/field";
import { Input } from "@/components/ui/form/inputs";
import { notifySaved } from "@/lib/cross-window";
import { editRowVer, sameBy } from "@/lib/edit-row-version";
import { toDateInput } from "@/lib/format";
import { localWallClock } from "@/lib/local-time";
import { app as appMessages } from "@/lib/messages/common";
import { todoItems as todoItemsMessages } from "@/lib/messages/todos";
import {
  findScheduleOverlapsAction,
  scheduleTodoItemAction,
  updateTodoItemAction,
} from "../actions";
import { overlapNote } from "../overlaps";
import { defaultCalendarForm, slotFromForm, type CalendarForm } from "../schemas/calendar-slot";
import type { TodoItemListRow } from "../schemas/todo-item";
import { todoItemFormValues } from "../schemas/todo-item-form";
import { runsOvernight, slotProblem, slotProblemMessage } from "../schemas/todo-schedule";
import { slotOf } from "../planner";

const P = todoItemsMessages.planner;

type Form = CalendarForm & { dueDate: string };

const sameSchedule = sameBy((r: TodoItemListRow) => [
  r.StartDate,
  r.DueDate,
  r.ScheduledStart,
  r.ScheduledEnd,
]);

/**
 * The to-do list's Calendar cell: opens a pop-up that books the to-do on the planner for a
 * day, its end running on to the next when it passes midnight. Several things at the same time are allowed: while a time is picked, a quiet note names
 * what else is booked then, and Save books it at once.
 */
export function TodoCalendarButton({
  row,
  children,
  fill = false,
}: {
  row: TodoItemListRow;
  children?: React.ReactNode;
  /** Fills a list cell, tinted on hover as the cells beside it are. */
  fill?: boolean;
}) {
  const router = useRouter();
  const [form, setForm] = useState<Form | null>(null);
  const [opened, setOpened] = useState(row);
  const [overlaps, setOverlaps] = useState<{ key: string; note: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const booked = slotOf(row.ScheduledStart, row.ScheduledEnd);
  const startDate = toDateInput(row.StartDate);
  const dueDate = toDateInput(row.DueDate);

  function open() {
    setOpened(row);
    const initial = defaultCalendarForm(
      {
        start: booked?.start ?? null,
        end: booked?.end ?? null,
        startDate: startDate || null,
        dueDate: dueDate || null,
      },
      localWallClock(),
    );
    setForm({ ...initial, dueDate });
    setError(null);
  }

  function close() {
    setForm(null);
  }

  const set = (key: keyof Form) => (event: React.ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value;
    setForm((current) => (current ? { ...current, [key]: value } : current));
    setError(null);
  };

  const day = form?.day;
  const startTime = form?.startTime;
  const endTime = form?.endTime;
  const slotKey = form ? `${day} ${startTime} ${endTime}` : null;
  useEffect(() => {
    if (!day || !startTime || !endTime || slotKey === null) return;
    const slot = slotFromForm({ day, startTime, endTime });
    if (slotProblem(slot.start, slot.end)) return;
    let current = true;
    findScheduleOverlapsAction({ todoItemId: row.TodoItemId, ...slot })
      .then((found) => {
        if (current)
          setOverlaps({ key: slotKey, note: found.ok ? overlapNote(found.data.overlaps) : null });
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [day, startTime, endTime, slotKey, row.TodoItemId]);
  const slotNow = day && startTime && endTime ? slotFromForm({ day, startTime, endTime }) : null;
  const overnight = slotNow && runsOvernight(slotNow) ? slotNow.end : null;
  const note = overlaps && overlaps.key === slotKey ? overlaps.note : null;

  async function save(current: Form) {
    const slot = slotFromForm(current);
    let rowVer = editRowVer(opened, row, sameSchedule);
    if (!row.Repeats && (current.day !== startDate || current.dueDate !== dueDate)) {
      const updated = await updateTodoItemAction({
        ...todoItemFormValues(row),
        rowVer: String(rowVer),
        startDate: current.day,
        dueDate: current.dueDate,
        localNow: localWallClock(),
      });
      if (!updated.ok) return setError(updated.error.message);
      rowVer = updated.data.RowVer;
      setOpened({ ...row, ...updated.data });
    }
    const result = await scheduleTodoItemAction({
      todoItemId: row.TodoItemId,
      rowVer,
      start: slot.start,
      end: slot.end,
      startWas: booked?.start,
      localNow: localWallClock(),
    });
    if (!result.ok) return setError(result.error.message);
    close();
    notifySaved();
    router.refresh();
  }

  function check(event: React.FormEvent) {
    event.preventDefault();
    if (!form) return;
    const slot = slotFromForm(form);
    const problem = slotProblem(slot.start, slot.end, {
      now: localWallClock().slice(0, 16),
      startWas: booked?.start,
    });
    if (problem) return setError(slotProblemMessage(problem, slot.start));
    startTransition(() => save(form));
  }

  const title = row.TodoItem ?? appMessages.untitled;
  return (
    <>
      <button
        type="button"
        onClick={open}
        aria-label={P.openCalendar(title)}
        className={
          fill
            ? `flex h-full min-w-0 flex-1 items-center px-3 text-left text-sm hover:bg-surface-sunken ${booked ? "text-inherit" : "text-ink-muted"}`
            : "rounded-md px-1 text-xs text-ink-muted hover:bg-hover"
        }
        data-testid={`todo-calendar-open-${row.TodoItemId}`}
      >
        {booked ? children : P.add}
      </button>
      <Dialog
        open={form !== null}
        onOpenChange={(next) => (next ? undefined : close())}
        title={P.addToCalendar}
      >
        {form ? (
          <form
            onSubmit={check}
            className="grid grid-cols-2 gap-3"
            data-testid="todo-calendar-form"
          >
            <Field label={todoItemsMessages.startDate} name="day">
              <Input type="date" required value={form.day} onChange={set("day")} />
            </Field>
            <Field label={todoItemsMessages.dueDate} name="dueDate">
              <Input
                type="date"
                value={form.dueDate}
                onChange={set("dueDate")}
                disabled={!!row.Repeats}
              />
            </Field>
            <Field label={P.startTime} name="startTime">
              <Input type="time" required value={form.startTime} onChange={set("startTime")} />
            </Field>
            <Field label={P.endTime} name="endTime">
              <Input type="time" required value={form.endTime} onChange={set("endTime")} />
            </Field>
            {overnight ? (
              <p
                className="col-span-2 text-xs text-ink-muted"
                role="status"
                data-testid="todo-calendar-overnight"
              >
                {P.endsNextDay(overnight.slice(11, 16), overnight.slice(0, 10))}
              </p>
            ) : null}
            {note ? (
              <p
                className="col-span-2 text-xs text-ink-muted"
                role="status"
                data-testid="todo-calendar-overlaps"
              >
                {note}
              </p>
            ) : null}
            {error ? (
              <p className="col-span-2 text-sm text-danger" role="alert">
                {error}
              </p>
            ) : null}
            <div className="col-span-2">
              <DialogActions onCancel={close}>
                <Button type="submit" disabled={pending}>
                  {P.addToCalendar}
                </Button>
              </DialogActions>
            </div>
          </form>
        ) : null}
      </Dialog>
    </>
  );
}
