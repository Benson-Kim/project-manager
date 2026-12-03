"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Input, Select } from "@/components/ui/form/inputs";
import { useToast } from "@/components/ui/toast";
import { notifySaved } from "@/lib/cross-window";
import { formatDate } from "@/lib/format";
import { messages } from "@/lib/messages";
import { createNonWorkingDaysAction, deleteNonWorkingDayAction } from "../actions/non-working-days";
import { monthGrid } from "../calendar";
import { nonWorkingDaysByDay } from "../non-working-days";
import {
  DEFAULT_NON_WORKING_DAY_ICON,
  MAX_NON_WORKING_DAYS_PER_SAVE,
  NON_WORKING_DAY_ICONS,
  NON_WORKING_DAY_KINDS,
  type NonWorkingDay,
  type NonWorkingDayIcon,
  type NonWorkingDayKind,
} from "../schemas/non-working-day";
import { NON_WORKING_DAY_EMOJI, nonWorkingDayIconLabel } from "./non-working-day-mark";

const N = messages.todoItems.nonWorkingDays;
const WEEKDAYS = messages.todoItems.repeat.weekdays;

/**
 * Marking days not worked: a mini month, several days at a time, with what they are chosen once
 * for the batch. A statutory holiday is set once for everyone, on every project, so only an
 * administrator offers that choice; vacation and days off are the signed-in person's own.
 */
export function NonWorkingDaysDialog({
  open,
  onOpenChange,
  month,
  canSetHoliday,
  days,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** "YYYY-MM". */
  month: string;
  canSetHoliday: boolean;
  days: readonly NonWorkingDay[];
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={N.title} description={N.intro}>
      {open ? (
        <DayPicker
          month={month}
          canSetHoliday={canSetHoliday}
          days={days}
          onDone={() => onOpenChange(false)}
        />
      ) : null}
    </Dialog>
  );
}

function DayPicker({
  month,
  canSetHoliday,
  days,
  onDone,
}: {
  month: string;
  canSetHoliday: boolean;
  days: readonly NonWorkingDay[];
  onDone: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const [pending, startTransition] = useTransition();
  const [summary, setSummary] = useState<string | null>(null);
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [kind, setKind] = useState<NonWorkingDayKind>("vacation");
  const [icon, setIcon] = useState<NonWorkingDayIcon>(DEFAULT_NON_WORKING_DAY_ICON.vacation);
  const [note, setNote] = useState("");

  const grid = useMemo(() => monthGrid(month), [month]);
  const marked = useMemo(() => nonWorkingDaysByDay(days, grid.window), [days, grid.window]);
  const weeks = Array.from({ length: 6 }, (_, w) => grid.days.slice(w * 7, w * 7 + 7));
  const kinds = canSetHoliday
    ? NON_WORKING_DAY_KINDS
    : NON_WORKING_DAY_KINDS.filter((k) => k !== "holiday");

  const chooseKind = (next: NonWorkingDayKind) => {
    setKind(next);
    setIcon(DEFAULT_NON_WORKING_DAY_ICON[next]);
  };

  const toggle = (day: string) =>
    setPicked((current) =>
      current.includes(day) ? current.filter((d) => d !== day) : [...current, day],
    );

  const save = () => {
    setSummary(null);
    if (picked.length === 0) {
      setSummary(N.pickDays);
      return;
    }
    startTransition(async () => {
      const result = await createNonWorkingDaysAction({
        kind,
        icon,
        note: note.trim() === "" ? null : note.trim(),
        dates: picked,
      });
      if (result.ok) {
        toast({ variant: "success", title: N.saved });
        announce(N.saved);
        setPicked([]);
        setNote("");
        notifySaved();
        router.refresh();
        onDone();
      } else setSummary(result.error.message);
    });
  };

  const remove = (day: NonWorkingDay) => {
    setSummary(null);
    startTransition(async () => {
      const result = await deleteNonWorkingDayAction({
        nonWorkingDayId: day.nonWorkingDayId,
        rowVer: day.rowVer,
      });
      if (result.ok) {
        notifySaved();
        router.refresh();
      } else setSummary(result.error.message);
    });
  };

  return (
    <div className="flex max-h-[calc(100dvh-7rem)] flex-col gap-3 overflow-y-auto">
      {summary ? <ErrorSummary message={summary} /> : null}

      <table className="w-full table-fixed border-collapse" aria-label={N.title}>
        <thead>
          <tr>
            {WEEKDAYS.map((weekday) => (
              <th key={weekday} scope="col" className="py-1 text-xs font-medium text-ink-muted">
                {weekday}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week[0]}>
              {week.map((day) => {
                const inMonth = day.startsWith(month);
                const mark = marked.get(day)?.[0];
                const mine = mark && (mark.userId !== null || canSetHoliday);
                const chosen = picked.includes(day);
                if (mark)
                  return (
                    <td key={day} className="border border-line p-0.5 text-center">
                      <button
                        type="button"
                        disabled={!mine || pending}
                        aria-label={mine ? N.remove(formatDate(day)) : N.on(formatDate(day))}
                        title={mine ? N.remove(formatDate(day)) : N.on(formatDate(day))}
                        data-testid="non-working-marked"
                        data-day={day}
                        onClick={() => (mine ? remove(mark) : undefined)}
                        className="inline-flex min-h-11 w-full flex-col items-center justify-center rounded text-xs disabled:opacity-60"
                      >
                        <span aria-hidden="true" className="tabular-nums">
                          {Number(day.slice(8))}
                        </span>
                        <span aria-hidden="true">{NON_WORKING_DAY_EMOJI[mark.icon]}</span>
                      </button>
                    </td>
                  );
                return (
                  <td key={day} className="border border-line p-0.5 text-center">
                    <button
                      type="button"
                      disabled={!inMonth || pending}
                      aria-pressed={chosen}
                      aria-label={formatDate(day)}
                      data-testid="non-working-day"
                      data-day={day}
                      onClick={() => toggle(day)}
                      className={`inline-flex min-h-11 w-full items-center justify-center rounded text-xs tabular-nums disabled:opacity-40 ${chosen ? "bg-accent-soft font-semibold text-accent" : "text-ink hover:bg-surface-raised"}`}
                    >
                      {Number(day.slice(8))}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>

      <p className="text-sm text-ink-muted" data-testid="non-working-picked">
        {N.picked(picked.length)}
      </p>

      <Field label={N.kindLabel} name="nonWorkingKind">
        <Select
          value={kind}
          disabled={pending}
          onChange={(event) => chooseKind(event.target.value as NonWorkingDayKind)}
        >
          {kinds.map((value) => (
            <option key={value} value={value}>
              {N[value]}
            </option>
          ))}
        </Select>
      </Field>
      <p className="text-xs text-ink-muted">
        {kind === "holiday" ? N.holidayIsEveryones : N.personalIsYours}
      </p>

      <Field label={N.markLabel} name="nonWorkingIcon">
        <Select
          value={icon}
          disabled={pending}
          onChange={(event) => setIcon(event.target.value as NonWorkingDayIcon)}
        >
          {NON_WORKING_DAY_ICONS.map((value) => (
            <option key={value} value={value}>
              {`${NON_WORKING_DAY_EMOJI[value]} ${nonWorkingDayIconLabel(value)}`}
            </option>
          ))}
        </Select>
      </Field>

      <Field label={N.noteLabel} name="nonWorkingNote">
        <Input
          value={note}
          disabled={pending}
          maxLength={120}
          placeholder={N.notePlaceholder}
          onChange={(event) => setNote(event.target.value)}
        />
      </Field>

      <div className="flex justify-end">
        <Button
          type="button"
          onClick={save}
          disabled={pending || picked.length === 0 || picked.length > MAX_NON_WORKING_DAYS_PER_SAVE}
          data-testid="non-working-save"
        >
          {N.save}
        </Button>
      </div>
    </div>
  );
}
