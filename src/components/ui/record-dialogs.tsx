"use client";

import { useState, useTransition } from "react";
import type { ActionResult } from "@/lib/action";
import { firstError } from "@/lib/action-error";
import { notifySaved } from "@/lib/cross-window";
import {
  actions as actionsMessages,
  confirmDelete as confirmDeleteMessages,
  errors as errorsMessages,
} from "@/lib/messages/common";
import { ConfirmDialog } from "./confirm-dialog";
import { ErrorSummary } from "./form/error-summary";

/** Which of a record's dialogs (new, rename, delete…) is open: one at a time. */
export function useRecordDialogs<Which extends string>() {
  const [open, setOpen] = useState<Which | null>(null);
  return {
    show: setOpen,
    close: () => setOpen(null),
    /** `open` and `onOpenChange` for the dialog of that name. */
    dialog: (which: Which) => ({
      open: open === which,
      onOpenChange: (isOpen: boolean) => setOpen(isOpen ? which : null),
    }),
  };
}

/** Asks before a record is deleted, deletes it, and says why when it could not be. */
export function DeleteRecordDialog({
  open,
  onOpenChange,
  entity,
  name,
  body,
  onDelete,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entity: string;
  name: string;
  body: string;
  onDelete: () => Promise<ActionResult<unknown>>;
  onDeleted: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const change = (isOpen: boolean) => {
    setError(null);
    onOpenChange(isOpen);
  };
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={change}
      title={confirmDeleteMessages.title(entity, name)}
      body={body}
      confirmLabel={actionsMessages.delete}
      pending={pending}
      onConfirm={() =>
        startTransition(async () => {
          try {
            const result = await onDelete();
            if (!result.ok) return setError(firstError(result.error));
            notifySaved();
            change(false);
            onDeleted();
          } catch {
            setError(errorsMessages.INTERNAL);
          }
        })
      }
    >
      <ErrorSummary message={error} />
    </ConfirmDialog>
  );
}
