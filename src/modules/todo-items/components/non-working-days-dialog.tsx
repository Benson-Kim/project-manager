"use client";

import { people as peopleMessages } from "@/lib/messages/projects";
import { errors as errorsMessages } from "@/lib/messages/common";
import { todoItems as todoItemsMessages } from "@/lib/messages/todos";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { AddingCombobox, type AddNew } from "@/components/ui/form/adding-combobox";
import { Field } from "@/components/ui/form/field";
import { Input, Select } from "@/components/ui/form/inputs";
import { useToast } from "@/components/ui/toast";
import { notifySaved } from "@/lib/cross-window";
import { formatDate } from "@/lib/format";
import { listPeopleAction } from "@/modules/people/actions";
import { PersonFormDialog } from "@/modules/people/components/person-form-dialog";
import type { Person } from "@/modules/people/schemas/person";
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
import {
  NON_WORKING_DAY_EMOJI,
  nonWorkingDayIconLabel,
  nonWorkingDayKindLabel,
} from "./non-working-day-mark";

const N = todoItemsMessages.nonWorkingDays;
const ADD_PERSON: AddNew = {
  label: peopleMessages.picker.addPerson,
  dialog: ({ name, onCreated, onClose }) => (
    <PersonFormDialog
      person={null}
      canEditAll
      canSetRate
      initialName={name}
      onCreated={(p) => onCreated({ value: String(p.personId), label: p.displayName })}
      onClose={onClose}
    />
  ),
};
const WEEKDAYS = todoItemsMessages.repeat.weekdays;

/**
 * Marking days not worked: a mini month, several days at a time, with what they are chosen once
 * for the batch. A day already marked can be picked again, so one person can have several entries
 * on it; the list under the month takes an entry off. A statutory holiday is set once for everyone, on every project, so only an
 * administrator offers that choice; vacation and days off are the signed-in person's own.
 */
export function NonWorkingDaysDialog({
  open,
  onOpenChange,
  month,
  canSetHoliday,
  days,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** "YYYY-MM". */
  month: string;
  canSetHoliday: boolean;
  days: readonly NonWorkingDay[];
  onChanged?: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={N.title} description={N.intro}>
      {open ? (
        <DayPicker
          month={month}
          canSetHoliday={canSetHoliday}
          days={days}
          onChanged={onChanged}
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
  onChanged,
  onDone,
}: {
  month: string;
  canSetHoliday: boolean;
  days: readonly NonWorkingDay[];
  onChanged?: () => void;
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
  // ADR-0089: whose days these are — the viewer's own ("me"), or a person's time off; null while
  // the box names nobody, when nothing can be saved.
  const [who, setWho] = useState<"me" | number | null>("me");
  const [people, setPeople] = useState<readonly Person[]>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  useEffect(() => {
    let live = true;
    void listPeopleAction({})
      .then((result) => {
        if (live && result.ok) setPeople(result.data.filter((p) => p.canSetTimeOff && !p.isMe));
      })
      .catch(() => {
        if (live) setPeople([]);
      });
    return () => {
      live = false;
    };
  }, []);

  const grid = useMemo(() => monthGrid(month), [month]);
  // The grid shows the days of whoever is chosen: holidays and the viewer's own, or holidays and
  // that person's time off.
  const marked = useMemo(
    () =>
      nonWorkingDaysByDay(
        who === "me"
          ? days
          : days
              .filter((d) => d.scope === "holiday" || (who !== null && d.personId === who))
              .map((d) => (d.scope === "person" ? { ...d, scope: "own" as const } : d)),
        grid.window,
      ),
    [days, grid.window, who],
  );
  const weeks = Array.from({ length: 6 }, (_, w) => grid.days.slice(w * 7, w * 7 + 7));
  const entries = grid.days
    .filter((day) => day.startsWith(month))
    .flatMap((day) => marked.get(day) ?? []);
  const entryLabel = (entry: NonWorkingDay) =>
    entry.note
      ? `${nonWorkingDayKindLabel(entry.kind)} — ${entry.note}`
      : nonWorkingDayKindLabel(entry.kind);
  const kinds =
    canSetHoliday && who === "me"
      ? NON_WORKING_DAY_KINDS
      : NON_WORKING_DAY_KINDS.filter((k) => k !== "holiday");

  /** Every day from `from` to `to`, added to the picked days. */
  const addRange = () => {
    setSummary(null);
    if (!from || !to || to < from) return;
    const range: string[] = [];
    for (
      let ms = Date.parse(`${from}T00:00:00Z`);
      ms <= Date.parse(`${to}T00:00:00Z`);
      ms += 86_400_000
    ) {
      range.push(new Date(ms).toISOString().slice(0, 10));
      if (range.length > MAX_NON_WORKING_DAYS_PER_SAVE) break;
    }
    const next = [...new Set([...picked, ...range])];
    if (next.length > MAX_NON_WORKING_DAYS_PER_SAVE) {
      setSummary(N.tooManyDays(MAX_NON_WORKING_DAYS_PER_SAVE));
      return;
    }
    setPicked(next);
  };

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
      try {
        const result = await createNonWorkingDaysAction({
          kind,
          icon,
          note: note.trim() === "" ? null : note.trim(),
          dates: picked,
          personId: who === "me" ? null : who,
        });
        if (result.ok) {
          toast({ variant: "success", title: N.saved });
          announce(N.saved);
          setPicked([]);
          setNote("");
          notifySaved();
          onChanged?.();
          router.refresh();
          onDone();
        } else setSummary(result.error.message);
      } catch {
        setSummary(errorsMessages.INTERNAL);
      }
    });
  };

  const remove = (day: NonWorkingDay) => {
    setSummary(null);
    startTransition(async () => {
      try {
        const result = await deleteNonWorkingDayAction({
          nonWorkingDayId: day.nonWorkingDayId,
          rowVer: day.rowVer,
        });
        if (result.ok) {
          notifySaved();
          onChanged?.();
          router.refresh();
        } else setSummary(result.error.message);
      } catch {
        setSummary(errorsMessages.INTERNAL);
      }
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
                const marks = marked.get(day) ?? [];
                const chosen = picked.includes(day);
                return (
                  <td key={day} className="border border-line p-0.5 text-center">
                    <button
                      type="button"
                      disabled={!inMonth || pending}
                      aria-pressed={chosen}
                      aria-label={
                        marks.length > 0
                          ? N.dayWithMarks(formatDate(day), marks.map(entryLabel).join(", "))
                          : formatDate(day)
                      }
                      data-testid="non-working-day"
                      data-day={day}
                      data-marks={marks.length}
                      onClick={() => toggle(day)}
                      className={`inline-flex min-h-control w-full flex-col items-center justify-center rounded text-xs tabular-nums disabled:opacity-40 ${chosen ? "bg-accent-soft font-semibold text-accent" : "text-ink hover:bg-surface-raised"}`}
                    >
                      <span>{Number(day.slice(8))}</span>
                      {marks.length > 0 ? (
                        <span aria-hidden="true">
                          {marks.map((mark) => NON_WORKING_DAY_EMOJI[mark.icon]).join("")}
                        </span>
                      ) : null}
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

      <section aria-label={N.markedTitle} className="flex flex-col gap-1">
        <h3 className="text-heading font-medium text-ink">{N.markedTitle}</h3>
        {entries.length === 0 ? (
          <p className="text-sm text-ink-muted">{N.none}</p>
        ) : (
          <ul className="flex flex-col gap-1" data-testid="non-working-entries">
            {entries.map((entry) => (
              <li
                key={entry.nonWorkingDayId}
                className="flex items-center justify-between gap-2 text-sm text-ink"
              >
                <span className="min-w-0 truncate">
                  <span className="tabular-nums">{formatDate(entry.day)}</span>{" "}
                  <span aria-hidden="true">{NON_WORKING_DAY_EMOJI[entry.icon]}</span>{" "}
                  {entryLabel(entry)}
                </span>
                {entry.canEdit ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="mini"
                    disabled={pending}
                    aria-label={N.remove(entryLabel(entry), formatDate(entry.day))}
                    data-testid="non-working-marked"
                    data-day={entry.day}
                    onClick={() => remove(entry)}
                  >
                    {N.removeShort}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="flex flex-wrap items-end gap-2">
        <Field label={N.fromLabel} name="nonWorkingFrom">
          <Input
            type="date"
            value={from}
            disabled={pending}
            onChange={(e) => setFrom(e.target.value)}
          />
        </Field>
        <Field label={N.toLabel} name="nonWorkingTo">
          <Input
            type="date"
            value={to}
            min={from || undefined}
            disabled={pending}
            onChange={(e) => setTo(e.target.value)}
          />
        </Field>
        <Button
          type="button"
          variant="secondary"
          onClick={addRange}
          disabled={pending || !from || !to || to < from}
          data-testid="non-working-add-range"
        >
          {N.addRange}
        </Button>
      </div>

      {kind !== "holiday" ? (
        <Field label={N.whoLabel} name="nonWorkingWho">
          <AddingCombobox
            name="nonWorkingWho"
            defaultValue={String(who ?? "")}
            options={[
              { value: "me", label: N.me },
              ...people.map((p) => ({ value: String(p.personId), label: p.displayName })),
            ]}
            onSelect={(option) => {
              setWho(!option ? null : option.value === "me" ? "me" : Number(option.value));
              setPicked([]);
            }}
            // A person just added is on no project yet, and only an administrator may set time
            // off for someone on none of their projects (ADR-0090).
            add={canSetHoliday ? ADD_PERSON : undefined}
          />
        </Field>
      ) : null}
      {kind !== "holiday" && people.length === 0 ? (
        <p className="text-xs text-ink-muted">{N.noPeople}</p>
      ) : null}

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
        {kind === "holiday"
          ? N.holidayIsEveryones
          : who === "me"
            ? N.personalIsYours
            : N.personIsShared}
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
          disabled={
            pending ||
            who === null ||
            picked.length === 0 ||
            picked.length > MAX_NON_WORKING_DAYS_PER_SAVE
          }
          data-testid="non-working-save"
        >
          {N.save}
        </Button>
      </div>
    </div>
  );
}
