"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Select } from "@/components/ui/form/inputs";
import { useLookupLists } from "@/components/ui/lookup-lists";
import { useToast } from "@/components/ui/toast";
import { rowAllows } from "@/lib/auth/actor-access";
import { notifySaved } from "@/lib/cross-window";
import { localWallClock } from "@/lib/local-time";
import {
  actions as actionsMessages,
  confirmDelete as confirmDeleteMessages,
} from "@/lib/messages/common";
import { todoItems as todoItemsMessages } from "@/lib/messages/todos";
import { deleteTodoItemAction, updateTodoItemAction } from "../actions";
import type { TodoItemListRow } from "../schemas/todo-item";
import { todoItemFormValues } from "../schemas/todo-item-form";

const M = todoItemsMessages.bulk;
const canEdit = rowAllows("todo-items:update");
const canDelete = rowAllows("todo-items:delete");

/**
 * The bar over the selected to-dos (prototype bulk actions): set a status or a priority on every
 * selected to-do, or delete them. Each change goes through the same action as one row's, so the
 * access rule and RowVer check hold per to-do; rows the person may not change are left out, and
 * the toast says how many were done and how many were not.
 */
export function TodoBulkActions({
  rows,
  selectedIds,
  clear,
}: {
  rows: readonly TodoItemListRow[];
  selectedIds: readonly (string | number)[];
  clear: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const { lists } = useLookupLists();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const selected = rows.filter((r) => selectedIds.map(Number).includes(r.TodoItemId));
  const editable = selected.filter(canEdit);
  const deletable = selected.filter(canDelete);

  const runAll = (
    targets: readonly TodoItemListRow[],
    one: (row: TodoItemListRow) => Promise<{ ok: boolean }>,
  ) =>
    startTransition(async () => {
      let done = 0;
      try {
        for (const row of targets) {
          try {
            if ((await one(row)).ok) done++;
          } catch {
            // Counted in failed below so remaining rows still run.
          }
        }
      } finally {
        const failed = targets.length - done;
        const title = failed ? M.partly(done, failed) : M.done(done);
        toast({ variant: failed ? "error" : "success", title });
        announce(title);
        setConfirming(false);
        clear();
        if (done > 0) {
          router.refresh();
          notifySaved();
        }
      }
    });

  const setField = (field: "status" | "priority", value: string) =>
    runAll(editable, (row) =>
      updateTodoItemAction({
        ...todoItemFormValues(row),
        [field]: value,
        localNow: localWallClock(),
      }),
    );

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="todo-bulk-actions">
      {editable.length > 0 ? (
        <>
          <Select
            aria-label={M.setStatus}
            value=""
            disabled={pending}
            data-testid="todo-bulk-status"
            onChange={(e) => e.target.value && setField("status", e.target.value)}
            className="min-h-control w-auto"
          >
            <option value="">{M.setStatus}</option>
            {lists["todo-item.status"]?.options.map((o) => (
              <option key={o.id} value={o.label}>
                {o.label}
              </option>
            ))}
          </Select>
          <Select
            aria-label={M.setPriority}
            value=""
            disabled={pending}
            data-testid="todo-bulk-priority"
            onChange={(e) => e.target.value && setField("priority", e.target.value)}
            className="min-h-control w-auto"
          >
            <option value="">{M.setPriority}</option>
            {lists["todo-item.priority"]?.options.map((o) => (
              <option key={o.id} value={o.label}>
                {o.label}
              </option>
            ))}
          </Select>
        </>
      ) : null}
      {deletable.length > 0 ? (
        <Button
          variant="destructive"
          disabled={pending}
          data-testid="todo-bulk-delete"
          onClick={() => setConfirming(true)}
        >
          {M.delete(deletable.length)}
        </Button>
      ) : null}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={confirmDeleteMessages.bulkTitle(deletable.length, M.entity(deletable.length))}
        body={confirmDeleteMessages.body}
        confirmLabel={actionsMessages.delete}
        pending={pending}
        onConfirm={() =>
          runAll(deletable, (row) =>
            deleteTodoItemAction({ todoItemId: row.TodoItemId, rowVer: row.RowVer }),
          )
        }
      />
    </div>
  );
}
