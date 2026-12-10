"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import type { ActionResult } from "@/lib/action";
import { notifySaved } from "@/lib/cross-window";
import { formatDate } from "@/lib/format";
import { localWallClock } from "@/lib/local-time";
import { messages } from "@/lib/messages";
import { completeTodoItemAction, dismissTodoAlertAction, snoozeTodoAlertAction } from "../actions";
import { snoozeLabel } from "../reminder-draft";
import type { UpcomingAlertRow } from "../schemas/todo-item";
import { TRIAGE_BUCKETS, triageOf, type TriageBucket } from "../triage";

const T = messages.todoItems.triage;

/**
 * The alert triage center (prototype AlertTriageCenter): the user's to-dos with an alert or a
 * near due date, in Missed / Upcoming / Snoozed, each with Complete, Snooze and Dismiss in place.
 * It opens on the first bucket that has anything in it.
 */
export function AlertTriage({
  rows,
  canComplete,
  canUpdateAlert,
}: {
  rows: UpcomingAlertRow[];
  canComplete: boolean;
  canUpdateAlert: boolean;
}) {
  const [now] = useState(() => localWallClock());
  const buckets = Object.fromEntries(
    TRIAGE_BUCKETS.map((b) => [b, rows.filter((row) => triageOf(row, now) === b)]),
  ) as Record<TriageBucket, UpcomingAlertRow[]>;
  const [tab, setTab] = useState<TriageBucket>(
    () => TRIAGE_BUCKETS.find((b) => buckets[b].length > 0) ?? "missed",
  );
  if (rows.length === 0) return null;
  const shown = buckets[tab];

  return (
    <section
      aria-labelledby="alert-triage-heading"
      data-testid="alert-triage"
      className="mb-4 rounded-xl border border-line bg-surface"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
        <h2 id="alert-triage-heading" className="text-sm font-semibold text-ink">
          {T.title}
        </h2>
        <div role="tablist" aria-label={T.title} className="flex gap-1">
          {TRIAGE_BUCKETS.map((bucket) => (
            <button
              key={bucket}
              type="button"
              role="tab"
              aria-selected={tab === bucket}
              data-testid={`triage-tab-${bucket}`}
              onClick={() => setTab(bucket)}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium ${
                tab === bucket ? "bg-accent-soft text-accent" : "text-ink-muted hover:bg-hover"
              }`}
            >
              {T.buckets[bucket]}
              <span
                className={`rounded-full px-1.5 tabular-nums ${
                  bucket === "missed" && buckets.missed.length > 0
                    ? "bg-danger-soft text-danger"
                    : "bg-surface-sunken"
                }`}
              >
                {buckets[bucket].length}
              </span>
            </button>
          ))}
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="px-4 py-3 text-xs text-ink-muted">{T.empty[tab]}</p>
      ) : (
        <ul role="tabpanel" className="max-h-64 divide-y divide-line overflow-y-auto">
          {shown.map((row) => (
            <TriageRow
              key={row.TodoItemId}
              row={row}
              bucket={tab}
              canComplete={canComplete}
              canUpdateAlert={canUpdateAlert}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function TriageRow({
  row,
  bucket,
  canComplete,
  canUpdateAlert,
}: {
  row: UpcomingAlertRow;
  bucket: TriageBucket;
  canComplete: boolean;
  canUpdateAlert: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const [pending, startTransition] = useTransition();
  const title = row.TodoItem ?? messages.app.untitled;
  const hasAlert = row.TodoAlertId !== null && row.AlertRowVer !== null;
  const snoozes = hasAlert
    ? (row.SnoozeOptions ?? "15,60")
        .split(",")
        .map((v) => Number(v.trim()))
        .filter((v) => Number.isInteger(v) && v > 0)
        .slice(0, 3)
    : [];
  const canSnooze =
    hasAlert && (row.MaxSnoozeCount === null || (row.SnoozeCount ?? 0) < row.MaxSnoozeCount);

  const run = (work: () => Promise<ActionResult<unknown>>, done: string) =>
    startTransition(async () => {
      const result = await work();
      if (result.ok) {
        toast({ variant: "success", title: done });
        announce(done);
        router.refresh();
        notifySaved();
      } else {
        toast({ variant: "error", title: result.error.message });
      }
    });

  return (
    <li
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2"
      data-testid="triage-row"
    >
      <span
        aria-hidden="true"
        className={`size-2 shrink-0 rounded-full ${
          bucket === "missed" ? "bg-danger" : bucket === "snoozed" ? "bg-warning" : "bg-accent"
        }`}
      />
      <Link
        href={`/todo?id=${row.TodoItemId}`}
        className="min-w-0 flex-1 truncate text-sm text-ink hover:text-accent"
      >
        {title}
      </Link>
      <span className="text-xs text-ink-muted">
        {row.AlertType === "Overdue" ? (
          <span className="font-semibold text-danger">{messages.todoItems.overdue}</span>
        ) : row.AlertType !== "Normal" ? (
          <span className="font-semibold text-warning">
            {messages.todoItems.approachingDeadline}
          </span>
        ) : null}
        {row.DueDate ? ` · ${formatDate(row.DueDate)}` : ""}
        {row.AlertDay
          ? ` · ${messages.todoItems.alertAt(formatDate(row.AlertDay), row.AlertTime?.slice(0, 5) ?? null)}`
          : ""}
      </span>
      <div className="flex flex-wrap gap-1">
        {canComplete ? (
          <Button
            type="button"
            size="compact"
            variant="secondary"
            pending={pending}
            data-testid="triage-complete"
            onClick={() =>
              run(
                () =>
                  completeTodoItemAction({
                    todoItemId: row.TodoItemId,
                    rowVer: row.RowVer,
                    localNow: localWallClock(),
                  }),
                T.completed(title),
              )
            }
          >
            {T.complete}
          </Button>
        ) : null}
        {canUpdateAlert && canSnooze
          ? snoozes.map((minutes) => (
              <Button
                key={minutes}
                type="button"
                size="compact"
                variant="secondary"
                pending={pending}
                data-testid={`triage-snooze-${minutes}`}
                onClick={() =>
                  run(
                    () =>
                      snoozeTodoAlertAction({
                        todoAlertId: row.TodoAlertId!,
                        snoozeMinutes: minutes,
                        rowVer: row.AlertRowVer!,
                        localNow: localWallClock(),
                      }),
                    messages.todoItems.snoozed,
                  )
                }
              >
                {messages.todoItems.reminderTab.snoozeFor(snoozeLabel(minutes))}
              </Button>
            ))
          : null}
        {canUpdateAlert && hasAlert ? (
          <Button
            type="button"
            size="compact"
            variant="secondary"
            pending={pending}
            data-testid="triage-dismiss"
            onClick={() =>
              run(
                () =>
                  dismissTodoAlertAction({
                    todoAlertId: row.TodoAlertId!,
                    rowVer: row.AlertRowVer!,
                  }),
                messages.todoItems.dismissed,
              )
            }
          >
            {messages.todoItems.dismiss}
          </Button>
        ) : null}
      </div>
    </li>
  );
}
