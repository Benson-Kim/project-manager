"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { DatePicker, Input, Select } from "@/components/ui/form/inputs";
import { useToast } from "@/components/ui/toast";
import type { ActionResult } from "@/lib/action";
import { notifySaved } from "@/lib/cross-window";
import { localWallClock } from "@/lib/local-time";
import { errors as errorsMessages, feedback as feedbackMessages } from "@/lib/messages/common";
import { todoItems as todoItemsMessages } from "@/lib/messages/todos";
import { clearTodoRecurrenceAction, setTodoRecurrenceAction } from "../actions";
import { ORDINALS, upcomingDates, type RecurrenceRule, type RepeatUnit } from "../recurrence";
import {
  applyPreset,
  bit,
  draftIsYearly,
  draftOf,
  errorsOf,
  patternKey,
  presetOf,
  PRESETS,
  ruleOf,
  summaryOf,
  WEEKDAYS,
  type Draft,
  type Ending,
  type Preset,
  type RuleErrors,
} from "../recurrence-draft";
import { recurrenceRuleSchema, type TodoRecurrence } from "../schemas/todo-recurrence";
import { compactLabel } from "./compact-label";

const R = todoItemsMessages.repeat;

function formatRecurrenceDate(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  const weekday = R.weekdays[(date.getUTCDay() + 6) % 7];
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${weekday}, ${month}/${day}`;
}

/**
 * The to-do's Repeat section (ADR-0059): its own form beside the alert, saved through the rule
 * actions. A rule write moves the to-do's RowVer, so every save refreshes the page.
 */
export function TodoRecurrenceSection({
  todoItemId,
  rowVer,
  startDate,
  recurrence,
  canEdit,
  onDirtyChange,
}: {
  todoItemId: number;
  /** The to-do's RowVer, the one token for the to-do and its rule. */
  rowVer: number;
  /** "YYYY-MM-DD", or null: a to-do repeats from its start date. */
  startDate: string | null;
  recurrence: TodoRecurrence | null;
  canEdit: boolean;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const saved = recurrence?.rule ?? null;
  const [open, setOpen] = useState(saved !== null);
  const [draft, setDraft] = useState(() => draftOf(saved, startDate ?? "2000-01-03"));
  const [shownRowVer, setShownRowVer] = useState(rowVer);
  const [dirty, setDirty] = useState(false);
  const [errors, setErrors] = useState<RuleErrors>({});
  const [summary, setSummary] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [pending, startTransition] = useTransition();
  // "Year(s)" is a month rule every 12, 24… months; this keeps the choice while "Every" is empty.
  const [yearUnit, setYearUnit] = useState(() => draftIsYearly(draft));
  // Custom stays picked once chosen, even while the rule still matches a preset.
  const [customPicked, setCustomPicked] = useState(false);

  const serverKey = JSON.stringify([todoItemId, rowVer, startDate, saved]);
  const [fromServerKey, setFromServerKey] = useState(serverKey);
  if (fromServerKey !== serverKey) {
    setFromServerKey(serverKey);
    if (!dirty) {
      const freshDraft = draftOf(saved, startDate ?? "2000-01-03");
      setShownRowVer(rowVer);
      setOpen(saved !== null);
      setDraft(freshDraft);
      setYearUnit(draftIsYearly(freshDraft));
      setCustomPicked(false);
      setErrors({});
      setSummary(null);
      setConflict(false);
    }
  }

  if (!canEdit && saved === null) return null;

  const change = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setDirty(true);
    onDirtyChange(true);
  };
  const rule = ruleOf(draft);
  const yearly = draftIsYearly(draft) || (yearUnit && draft.unit === "Month");
  // The chips follow the draft, so editing "Every" or the days lands on Custom, as in the prototype.
  const preset: Preset = open ? (customPicked ? "Custom" : presetOf(draft)) : "None";
  const patternChanges = saved !== null && patternKey(rule) !== patternKey(saved);
  const valid = recurrenceRuleSchema.safeParse(rule).success;
  const nextDates =
    open && startDate && valid
      ? upcomingDates({ startDate, dueDate: null }, rule, localWallClock().slice(0, 10), 4)
      : [];

  const fieldErrors = (key: keyof RecurrenceRule) => {
    const message = errors[key];
    return message ? [message] : undefined;
  };

  const finish = (result: ActionResult<unknown>) => {
    if (result.ok) {
      setDirty(false);
      onDirtyChange(false);
      toast({ variant: "success", title: feedbackMessages.saved });
      announce(feedbackMessages.saved);
      router.refresh();
      notifySaved();
    } else {
      setSummary(result.error.message);
      if (result.error.code === "CONFLICT") setConflict(true);
    }
  };

  const reload = () => {
    const freshDraft = draftOf(saved, startDate ?? "2000-01-03");
    setDirty(false);
    onDirtyChange(false);
    setConflict(false);
    setSummary(null);
    setErrors({});
    setShownRowVer(rowVer);
    setOpen(saved !== null);
    setDraft(freshDraft);
    setYearUnit(draftIsYearly(freshDraft));
    setCustomPicked(false);
    router.refresh();
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = recurrenceRuleSchema.safeParse(rule);
    if (!parsed.success) {
      setErrors(errorsOf(parsed.error));
      setSummary(errorsMessages.VALIDATION);
      return;
    }
    setErrors({});
    setSummary(null);
    setConflict(false);
    startTransition(async () => {
      try {
        finish(
          await setTodoRecurrenceAction({
            todoItemId,
            rowVer: shownRowVer,
            rule: parsed.data,
            localNow: localWallClock(),
          }),
        );
      } catch {
        setSummary(errorsMessages.INTERNAL);
      }
    });
  };

  const onRemove = () => {
    startTransition(async () => {
      try {
        const result = await clearTodoRecurrenceAction({ todoItemId, rowVer: shownRowVer });
        setConfirmRemove(false);
        setOpen(!result.ok);
        finish(result);
      } catch {
        setConfirmRemove(false);
        setSummary(errorsMessages.INTERNAL);
      }
    });
  };

  const choosePreset = (next: Preset) => {
    setCustomPicked(next === "Custom");
    if (next === "None") {
      if (saved) setConfirmRemove(true);
      else {
        setDirty(false);
        onDirtyChange(false);
      }
      setOpen(false);
      return;
    }
    setOpen(true);
    if (next !== "Custom") setYearUnit(next === "Yearly");
    if (next !== "Custom") setDraft((d) => applyPreset(d, next));
    setDirty(true);
    onDirtyChange(true);
  };

  return (
    <div className="flex flex-col gap-4" data-testid="todo-repeat">
      <div>
        <label className="mb-1.5 block text-[11px] font-semibold text-ink-muted">
          {R.presetLabel}
        </label>
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={preset === option}
              onClick={() => choosePreset(option)}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                preset === option
                  ? "border-accent bg-accent-soft text-accent"
                  : "border-line bg-surface text-ink-muted hover:border-accent"
              }`}
            >
              {R.presets[option]}
            </button>
          ))}
        </div>
      </div>
      {open && startDate === null ? (
        <p className="p-6 text-center text-xs text-ink-muted">{R.needsStartDate}</p>
      ) : null}
      {open && startDate !== null ? (
        <form
          id="todo-repeat-form"
          noValidate
          onSubmit={onSubmit}
          data-testid="todo-repeat-form"
          className="space-y-4"
        >
          <fieldset disabled={!canEdit} className="flex flex-col gap-4 text-xs">
            <ErrorSummary message={summary} />
            {conflict ? (
              <div>
                <Button type="button" variant="secondary" onClick={reload}>
                  {todoItemsMessages.reload}
                </Button>
              </div>
            ) : null}
            <div className="space-y-3 rounded-xl border border-line bg-surface-raised p-3">
              <div className="flex items-center gap-2">
                <span className="font-medium text-ink-muted">{R.every}</span>
                <Input
                  type="number"
                  name="repeatRuleEvery"
                  aria-label={R.every}
                  min={1}
                  max={yearly ? 83 : 999}
                  className="w-16 px-2 py-1.5 text-center text-xs tabular-nums"
                  value={yearly ? String(Number(draft.every) / 12) : draft.every}
                  onChange={(e) =>
                    change({
                      every:
                        yearly && e.target.value !== ""
                          ? String(Number(e.target.value) * 12)
                          : e.target.value,
                    })
                  }
                />
                <Select
                  name="repeatRuleUnit"
                  aria-label={R.unit}
                  value={yearly ? "Year" : draft.unit}
                  onChange={(e) => {
                    const unit = e.target.value;
                    const n = Math.max(
                      1,
                      Number(yearly ? Number(draft.every) / 12 : draft.every) || 1,
                    );
                    setYearUnit(unit === "Year");
                    if (unit === "Year") change({ unit: "Month", every: String(n * 12) });
                    else change({ unit: unit as RepeatUnit, every: String(n) });
                  }}
                  className="flex-1 px-2.5 py-1.5 text-xs"
                >
                  {(["Hour", "Day", "Week", "Month", "Year"] as const).map((unit) => (
                    <option key={unit} value={unit}>
                      {R.unitOptions[unit]}
                    </option>
                  ))}
                </Select>
              </div>
              {draft.unit === "Hour" ? (
                <Field
                  label={R.startTime}
                  name="repeatRuleStartTime"
                  errors={fieldErrors("startTime")}
                  labelClassName={compactLabel}
                >
                  <Input
                    type="time"
                    name="repeatRuleStartTime"
                    value={draft.startTime}
                    onChange={(e) => change({ startTime: e.target.value })}
                  />
                </Field>
              ) : null}
              {draft.unit === "Week" ? (
                <fieldset className="flex flex-col gap-2">
                  <legend className={`mb-2 ${compactLabel}`}>{R.days}</legend>
                  <div className="grid grid-cols-7 gap-1">
                    {WEEKDAYS.map((day) => (
                      <button
                        key={day}
                        type="button"
                        onClick={() => change({ weekdays: draft.weekdays ^ bit(day) })}
                        className={`rounded-lg border py-1.5 text-[11px] font-medium ${
                          (draft.weekdays & bit(day)) !== 0
                            ? "border-accent bg-accent text-on-accent"
                            : "border-line bg-surface text-ink-muted"
                        }`}
                      >
                        {R.weekdays[day - 1]}
                      </button>
                    ))}
                  </div>
                  {errors.weekdays ? (
                    <p role="alert" className="text-xs text-danger">
                      {errors.weekdays}
                    </p>
                  ) : null}
                </fieldset>
              ) : null}
              {draft.unit === "Month" && !yearly ? (
                <div className="space-y-2">
                  <label className="flex cursor-pointer items-center gap-2 text-[11px]">
                    <input
                      type="radio"
                      checked={draft.monthMode !== "NthWeekday"}
                      onChange={() =>
                        change({
                          monthMode: draft.monthMode === "LastDay" ? "LastDay" : "DayOfMonth",
                        })
                      }
                      className="text-accent"
                    />
                    <span>{R.onDay}</span>
                    <Select
                      name="repeatRuleMonthDay"
                      value={draft.monthMode === "LastDay" ? "last" : String(draft.monthDay)}
                      onChange={(event) =>
                        change({
                          monthMode: event.target.value === "last" ? "LastDay" : "DayOfMonth",
                          monthDay:
                            event.target.value === "last"
                              ? draft.monthDay
                              : Number(event.target.value),
                        })
                      }
                      className="w-auto px-2 py-1 text-xs"
                    >
                      {Array.from({ length: 31 }, (_, index) => (
                        <option key={index + 1} value={index + 1}>
                          {index + 1}
                        </option>
                      ))}
                      <option value="last">{R.lastDay}</option>
                    </Select>
                    <span>{R.ofTheMonth}</span>
                  </label>
                  <label className="flex cursor-pointer flex-wrap items-center gap-2 text-[11px]">
                    <input
                      type="radio"
                      checked={draft.monthMode === "NthWeekday"}
                      onChange={() => change({ monthMode: "NthWeekday" })}
                      className="text-accent"
                    />
                    <span>{R.onThe}</span>
                    <Select
                      name="repeatRuleOrdinal"
                      value={String(draft.ordinal)}
                      onChange={(event) => change({ ordinal: Number(event.target.value) })}
                      className="w-auto px-2 py-1 text-xs"
                    >
                      {ORDINALS.map((ordinal) => (
                        <option key={ordinal} value={ordinal}>
                          {R.ordinals[ordinal]}
                        </option>
                      ))}
                    </Select>
                    <Select
                      name="repeatRuleWeekday"
                      value={String(draft.weekday)}
                      onChange={(event) => change({ weekday: Number(event.target.value) })}
                      className="w-auto px-2 py-1 text-xs"
                    >
                      {WEEKDAYS.map((day) => (
                        <option key={day} value={day}>
                          {R.weekdays[day - 1]}
                        </option>
                      ))}
                    </Select>
                  </label>
                </div>
              ) : null}
              {yearly ? (
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-ink-muted">{R.every}</span>
                  <Select
                    name="repeatRuleYearMonth"
                    aria-label={R.months[draft.yearMonth]}
                    value={String(draft.yearMonth)}
                    onChange={(event) => change({ yearMonth: Number(event.target.value) })}
                    className="flex-1 px-2 py-1.5 text-xs"
                  >
                    {R.months.map((month, index) => (
                      <option key={month} value={index}>
                        {month}
                      </option>
                    ))}
                  </Select>
                  <Input
                    type="number"
                    name="repeatRuleYearDay"
                    aria-label={R.yearDay}
                    min={1}
                    max={31}
                    className="w-16 text-center text-xs tabular-nums"
                    value={draft.yearDay}
                    onChange={(event) =>
                      change({
                        yearDay: Math.min(31, Math.max(1, Number(event.target.value) || 1)),
                      })
                    }
                  />
                </div>
              ) : null}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field
                label={R.weekend}
                name="repeatRuleWeekendHandling"
                labelClassName={compactLabel}
              >
                <Select
                  name="repeatRuleWeekendHandling"
                  value={draft.weekendHandling}
                  onChange={(event) =>
                    change({
                      weekendHandling: event.target.value as Draft["weekendHandling"],
                    })
                  }
                  className="text-xs"
                >
                  <option value="allow">{R.weekendAllow}</option>
                  <option value="prevFri">{R.weekendPrevFri}</option>
                  <option value="nextMon">{R.weekendNextMon}</option>
                </Select>
              </Field>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label={R.ends} name="repeatRuleEnds" labelClassName={compactLabel}>
                <Select
                  name="repeatRuleEnds"
                  value={draft.ending}
                  onChange={(e) => change({ ending: e.target.value as Ending })}
                  className="text-xs"
                >
                  <option value="never">{R.endsNever}</option>
                  <option value="on">{R.endsOn}</option>
                  <option value="after">{R.endsAfter}</option>
                </Select>
              </Field>
              {draft.ending === "on" ? (
                <Field
                  label={R.endsOnDate}
                  name="repeatRuleEndsOn"
                  errors={fieldErrors("endsOn")}
                  labelClassName={compactLabel}
                >
                  <DatePicker
                    name="repeatRuleEndsOn"
                    min={startDate}
                    value={draft.endsOn}
                    onChange={(e) => change({ endsOn: e.target.value })}
                    className="text-xs"
                  />
                </Field>
              ) : null}
              {draft.ending === "after" ? (
                <Field
                  label={R.endsAfterCount}
                  name="repeatRuleEndsAfter"
                  errors={fieldErrors("endsAfter")}
                  labelClassName={compactLabel}
                >
                  <Input
                    type="number"
                    name="repeatRuleEndsAfter"
                    min={1}
                    max={999}
                    value={draft.endsAfter}
                    onChange={(e) => change({ endsAfter: e.target.value })}
                    className="text-xs"
                  />
                </Field>
              ) : null}
            </div>
            {patternChanges ? (
              <p role="status" className="text-xs text-ink-muted" data-testid="todo-repeat-warning">
                {R.patternWarning}
              </p>
            ) : null}
            {open ? (
              <div className="space-y-2 rounded-xl border border-accent/30 bg-accent-soft p-3.5">
                <div className="flex items-center gap-1.5 font-semibold text-accent">
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    className="size-3.5"
                  >
                    <path d="M20 11a8.1 8.1 0 0 0-15.5-2M4 4v5h5M4 13a8.1 8.1 0 0 0 15.5 2M20 20v-5h-5" />
                  </svg>
                  <span data-testid="todo-repeat-summary">{summaryOf(rule)}</span>
                </div>
                <div className="text-[11px] text-ink-muted">
                  <div className="mb-1 font-medium">{R.nextFour}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {nextDates.length ? (
                      nextDates.map((date) => (
                        <span
                          key={date}
                          className="rounded-md border border-accent/20 bg-surface px-2 py-0.5 font-medium tabular-nums"
                        >
                          {formatRecurrenceDate(date)}
                        </span>
                      ))
                    ) : (
                      <span>{R.noUpcoming}</span>
                    )}
                  </div>
                </div>
              </div>
            ) : null}
          </fieldset>
        </form>
      ) : open ? null : (
        <div className="p-6 text-center text-xs text-ink-muted">{R.pickPreset}</div>
      )}
      {saved && canEdit ? (
        <ConfirmDialog
          open={confirmRemove}
          onOpenChange={setConfirmRemove}
          title={R.removeTitle}
          body={R.removeBody}
          confirmLabel={R.remove}
          onConfirm={onRemove}
          pending={pending}
        />
      ) : null}
    </div>
  );
}
