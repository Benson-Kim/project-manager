"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/dialog";
import { Field } from "@/components/ui/form/field";
import { DatePicker } from "@/components/ui/form/inputs";
import { formatDate } from "@/lib/format";
import { boardFlow as boardFlowMessages, boards as boardsMessages } from "@/lib/messages/boards";
import { readBoardMetricsAction } from "../actions";
import {
  barPercent,
  boardMetricsInput,
  defaultFlowRange,
  flowDays,
  summariseFlow,
  type BoardMetrics,
  type FlowSprint,
  type FlowSummary,
} from "../schemas/board-flow";
import type { BoardSprintViewRow } from "../schemas/board-view";

const F = boardFlowMessages;

const CHART = "flex h-24 gap-1 rounded-sm border border-line bg-surface-sunken p-2";
const TABLE = "w-full text-left text-sm";
const HEAD = "py-1 pr-3 text-xs font-medium text-ink-muted";
const CELL = "py-1 pr-3 tabular-nums";

/**
 * "Flow and burndown" on a board: lead and cycle time, cards finished per week, the oldest open
 * cards and each sprint's burndown, for the days chosen. Every chart has its figures as text next to
 * it, and nothing is worked out here beyond formatting: the database computes the figures.
 */
export function FlowDrawer({
  boardId,
  sprints,
  today,
}: {
  boardId: number;
  sprints: readonly BoardSprintViewRow[];
  today: string;
}) {
  const [open, setOpen] = useState(false);
  const [range, setRange] = useState(() => defaultFlowRange(today));
  const [metrics, setMetrics] = useState<BoardMetrics | null>(null);
  const [errors, setErrors] = useState<{ from?: string[]; to?: string[] }>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const latest = useRef(0);
  const sprintNames = useMemo(
    () => new Map(sprints.map((sprint) => [sprint.BoardSprintId, sprint.Name])),
    [sprints],
  );
  const summary = useMemo(
    () => (metrics ? summariseFlow(metrics, sprintNames) : null),
    [metrics, sprintNames],
  );

  function load(next: { from: string; to: string }) {
    const parsed = boardMetricsInput.safeParse({ boardId, ...next });
    if (!parsed.success) {
      const found: { from?: string[]; to?: string[] } = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] === "from" ? "from" : "to";
        (found[key] ??= []).push(issue.message);
      }
      setErrors(found);
      return;
    }
    setErrors({});
    setFailure(null);
    const call = ++latest.current;
    startTransition(async () => {
      const result = await readBoardMetricsAction(parsed.data);
      if (call !== latest.current) return;
      if (result.ok) setMetrics(result.data);
      else setFailure(result.error.message);
    });
  }

  function show(next: boolean) {
    setOpen(next);
    if (next) load(range);
  }

  return (
    <>
      <Button
        type="button"
        variant="secondary"
        size="compact"
        onClick={() => show(true)}
        data-testid="board-flow-open"
      >
        {F.trigger}
      </Button>
      <Sheet open={open} onOpenChange={show} title={F.title} description={F.description} wide>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            load(range);
          }}
        >
          <Field label={F.from} name="from" errors={errors.from}>
            <DatePicker
              name="from"
              value={range.from}
              max={today}
              onChange={(event) => setRange((r) => ({ ...r, from: event.target.value }))}
            />
          </Field>
          <Field label={F.to} name="to" errors={errors.to}>
            <DatePicker
              name="to"
              value={range.to}
              onChange={(event) => setRange((r) => ({ ...r, to: event.target.value }))}
            />
          </Field>
          <Button type="submit" size="compact" pending={pending}>
            {F.show}
          </Button>
        </form>
        <p className="mt-3 text-sm text-ink-muted" data-testid="board-flow-no-history">
          {F.noHistory}
        </p>
        {failure ? (
          <p role="alert" className="mt-3 text-sm text-danger">
            {failure}
          </p>
        ) : null}
        <div aria-busy={pending} aria-live="polite" className="mt-4 flex flex-col gap-6">
          {summary ? <FlowSections summary={summary} /> : pending ? <p>{F.loading}</p> : null}
        </div>
      </Sheet>
    </>
  );
}

function FlowSections({ summary }: { summary: FlowSummary }) {
  return (
    <>
      <Section title={F.times} hint={F.timesHint}>
        {summary.anyFinished ? (
          <table className={TABLE} data-testid="board-flow-times">
            <thead>
              <tr>
                <th className={HEAD}>{F.measure}</th>
                <th className={HEAD}>{F.p50}</th>
                <th className={HEAD}>{F.p85}</th>
              </tr>
            </thead>
            <tbody>
              <TimesRow label={F.lead} values={summary.lead} />
              <TimesRow label={F.cycle} values={summary.cycle} />
            </tbody>
          </table>
        ) : (
          <p className="text-sm text-ink-muted">{F.noneFinished}</p>
        )}
      </Section>
      <Throughput summary={summary} />
      <Ageing summary={summary} />
      <Section title={F.burndown} hint={F.burndownHint}>
        {summary.sprints.length ? (
          summary.sprints.map((sprint) => <Burndown key={sprint.sprintId} sprint={sprint} />)
        ) : (
          <p className="text-sm text-ink-muted">{F.noSprints}</p>
        )}
      </Section>
    </>
  );
}

function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-medium text-ink">{title}</h3>
      {hint ? <p className="text-sm text-ink-muted">{hint}</p> : null}
      {children}
    </section>
  );
}

function TimesRow({
  label,
  values,
}: {
  label: string;
  values: { p50: string | null; p85: string | null };
}) {
  return (
    <tr className="border-t border-line">
      <th scope="row" className="py-1 pr-3 font-normal">
        {label}
      </th>
      <td className={CELL}>{values.p50 === null ? F.blank : F.days(values.p50)}</td>
      <td className={CELL}>{values.p85 === null ? F.blank : F.days(values.p85)}</td>
    </tr>
  );
}

function Throughput({ summary }: { summary: FlowSummary }) {
  const { weeks, weekPeak, totalFinished } = summary;
  return (
    <Section title={F.throughput}>
      <div
        role="img"
        aria-label={F.throughputChart(totalFinished, weeks.length)}
        className={`${CHART} items-end`}
      >
        {weeks.map((week) => (
          <div key={week.WeekStart} className="flex h-full flex-1 items-end">
            <div
              className="w-full rounded-t-sm bg-accent-strong"
              style={{ height: `${barPercent(week.Completed, weekPeak)}%` }}
            />
          </div>
        ))}
      </div>
      <div className="max-h-48 overflow-y-auto">
        <table className={TABLE} data-testid="board-flow-weeks">
          <thead>
            <tr>
              <th className={HEAD}>{F.weekOf}</th>
              <th className={HEAD}>{F.finished}</th>
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week.WeekStart} className="border-t border-line">
                <td className={CELL}>{formatDate(week.WeekStart)}</td>
                <td className={CELL}>{week.Completed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function Ageing({ summary }: { summary: FlowSummary }) {
  const { ageing, agePeak } = summary;
  return (
    <Section title={F.ageing}>
      {ageing.length ? (
        <div className="max-h-72 overflow-y-auto">
          <table className={TABLE} data-testid="board-flow-ageing">
            <thead>
              <tr>
                <th className={HEAD}>{F.card}</th>
                <th className={HEAD}>{F.column}</th>
                <th className={HEAD}>{F.age}</th>
              </tr>
            </thead>
            <tbody>
              {ageing.map((card) => (
                <tr key={card.BoardCardId} className="border-t border-line align-top">
                  <td className="py-1 pr-3 break-words">
                    {card.Title ?? boardsMessages.untitledCard}
                  </td>
                  <td className="py-1 pr-3">{card.ColumnName}</td>
                  <td className={`${CELL} w-36`}>
                    <span>{F.days(figure(card.AgeDays))}</span>
                    <span
                      aria-hidden="true"
                      className="mt-1 block h-1.5 rounded-sm bg-surface-sunken"
                    >
                      <span
                        className="block h-full rounded-sm bg-danger"
                        style={{ width: `${barPercent(card.AgeDays, agePeak)}%` }}
                      />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-ink-muted">{F.noOpen}</p>
      )}
    </Section>
  );
}

const figure = (value: number | null) => flowDays(value) ?? F.blank;

function Burndown({ sprint }: { sprint: FlowSprint }) {
  return (
    <div className="flex flex-col gap-2" data-testid={`board-flow-sprint-${sprint.sprintId}`}>
      <h4 className="text-sm text-ink">{sprint.name}</h4>
      <div role="img" aria-label={F.burndownChart(sprint.name)} className={`${CHART} items-end`}>
        {sprint.days.map((day) => (
          <div key={day.Day} className="relative flex h-full flex-1 items-end">
            <div
              className="w-full rounded-t-sm bg-success"
              style={{ height: `${barPercent(day.Remaining, sprint.peak)}%` }}
            />
            <div
              className="absolute inset-x-0 border-t border-dashed border-warning"
              style={{ bottom: `${barPercent(day.IdealRemaining, sprint.peak)}%` }}
            />
          </div>
        ))}
      </div>
      <div className="max-h-48 overflow-y-auto">
        <table className={TABLE}>
          <thead>
            <tr>
              <th className={HEAD}>{F.day}</th>
              <th className={HEAD}>{F.remaining}</th>
              <th className={HEAD}>{F.ideal}</th>
            </tr>
          </thead>
          <tbody>
            {sprint.days.map((day) => (
              <tr key={day.Day} className="border-t border-line">
                <td className={CELL}>{formatDate(day.Day)}</td>
                <td className={CELL}>{figure(day.Remaining)}</td>
                <td className={CELL}>{figure(day.IdealRemaining)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
