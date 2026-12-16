"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chevron } from "@/components/ui/chevron";
import { useToast } from "@/components/ui/toast";
import type { ActionResult } from "@/lib/action";
import { notifySaved } from "@/lib/cross-window";
import { formatDate } from "@/lib/format";
import { localWallClock } from "@/lib/local-time";
import { app as appMessages, errors as errorsMessages } from "@/lib/messages/common";
import { todoItems as todoItemsMessages } from "@/lib/messages/todos";
import { completeTodoItemAction, dismissTodoAlertAction, snoozeTodoAlertAction } from "../actions";
import { SnoozePopover } from "./snooze-popover";
import type { UpcomingAlertRow } from "../schemas/todo-item";
import { TRIAGE_BUCKETS, triageOf, type TriageBucket } from "../triage";

const T = todoItemsMessages.triage;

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
  // Three rows, so the alerts never take over the page; the rest one click away.
  const [expanded, setExpanded] = useState(false);
  if (rows.length === 0) return null;
  const all = buckets[tab];
  const shown = expanded ? all : all.slice(0, COLLAPSED_ROWS);

  return (
    <Card
      id="alert-triage-heading"
      title={T.title}
      testId="alert-triage"
      className="mb-4"
      flush
      action={
        <>
          <div
            role="tablist"
            aria-label={T.title}
            className="inline-flex h-8 items-center rounded-lg border border-line bg-surface-sunken p-0.5"
          >
            {TRIAGE_BUCKETS.map((bucket) => {
              const active = tab === bucket;
              const tone = BUCKET_TONES[bucket];
              const count = buckets[bucket].length;
              return (
                <button
                  key={bucket}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`triage-tab-${bucket}`}
                  onClick={() => setTab(bucket)}
                  className={`inline-flex h-full items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors duration-(--duration-fast) ${
                    active ? `${tone.tab} shadow-sm` : "text-ink-muted hover:text-ink"
                  }`}
                >
                  {T.buckets[bucket]}
                  <span
                    className={`rounded-full px-1.5 tabular-nums ${
                      active ? "bg-surface" : count > 0 ? tone.count : "bg-surface"
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
          {all.length > COLLAPSED_ROWS ? (
            <button
              type="button"
              aria-expanded={expanded}
              data-testid="triage-show-all"
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line px-2.5 text-xs font-medium text-ink-muted transition-colors duration-(--duration-fast) hover:bg-surface-raised hover:text-ink"
            >
              {expanded ? T.showFewer : T.showAll(all.length)}
              <Chevron open={expanded} />
            </button>
          ) : null}
        </>
      }
    >
      {shown.length === 0 ? (
        <p className="px-4 py-3 text-xs text-ink-muted">{T.empty[tab]}</p>
      ) : (
        // The tab panel wraps the list: a role on the <ul> itself would hide that it is a list.
        <div role="tabpanel" className="max-h-96 overflow-y-auto">
          <ul className="divide-y divide-line">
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
        </div>
      )}
    </Card>
  );
}

/**
 * Each bucket in the colour of what it means, as its rows' dots are: missed is red, upcoming the
 * brand blue, snoozed amber. Classes written out in full so Tailwind sees them.
 */
const BUCKET_TONES: Record<TriageBucket, { tab: string; count: string }> = {
  missed: { tab: "bg-danger-soft text-danger", count: "bg-danger-soft text-danger" },
  upcoming: { tab: "bg-accent-soft text-accent", count: "bg-accent-soft text-accent" },
  snoozed: { tab: "bg-warning-soft text-warning", count: "bg-warning-soft text-warning" },
};

const COLLAPSED_ROWS = 3;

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
  const title = row.TodoItem ?? appMessages.untitled;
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
      try {
        const result = await work();
        if (result.ok) {
          toast({ variant: "success", title: done });
          announce(done);
          router.refresh();
          notifySaved();
        } else {
          toast({ variant: "error", title: result.error.message });
        }
      } catch {
        toast({ variant: "error", title: errorsMessages.INTERNAL });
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
          <span className="font-semibold text-danger">{todoItemsMessages.overdue}</span>
        ) : row.AlertType !== "Normal" ? (
          <span className="font-semibold text-warning">
            {todoItemsMessages.approachingDeadline}
          </span>
        ) : null}
        {row.DueDate ? ` · ${formatDate(row.DueDate)}` : ""}
        {row.AlertDay
          ? ` · ${todoItemsMessages.alertAt(formatDate(row.AlertDay), row.AlertTime?.slice(0, 5) ?? null)}`
          : ""}
      </span>
      <div className="flex flex-wrap gap-1">
        {canComplete ? (
          <Button
            type="button"
            size="mini"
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
        {canUpdateAlert && canSnooze ? (
          <SnoozePopover
            quick={snoozes}
            pending={pending}
            onSnooze={(minutes) =>
              run(
                () =>
                  snoozeTodoAlertAction({
                    todoAlertId: row.TodoAlertId!,
                    snoozeMinutes: minutes,
                    rowVer: row.AlertRowVer!,
                    localNow: localWallClock(),
                  }),
                todoItemsMessages.snoozed,
              )
            }
          />
        ) : null}
        {canUpdateAlert && hasAlert ? (
          <Button
            type="button"
            size="mini"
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
                todoItemsMessages.dismissed,
              )
            }
          >
            {todoItemsMessages.dismiss}
          </Button>
        ) : null}
      </div>
    </li>
  );
}
