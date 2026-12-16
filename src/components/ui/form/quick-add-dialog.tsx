"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/lib/action";
import { notifySaved } from "@/lib/cross-window";
import { errors as errorsMessages, actions as actionsMessages } from "@/lib/messages/common";
import { Button } from "../button";
import { Dialog, DialogActions } from "../dialog";
import { useToast } from "../toast";
import { ErrorSummary } from "./error-summary";

/** The short form a picker opens to add a record: the few fields it needs, saved and handed back. */
export function QuickAddDialog<R>({
  title,
  testId,
  save,
  savedText,
  refresh = false,
  onSaved,
  onClose,
  children,
}: {
  title: string;
  /** Names the form (`<testId>-quick-form`) and its Save (`<testId>-quick-save`). */
  testId: string;
  /** `text` reads a field as the form has it, "" when it is empty. */
  save: (text: (field: string) => string) => Promise<ActionResult<R>>;
  savedText: (record: R) => string;
  /** Reload the page behind, for an action that does not revalidate it. */
  refresh?: boolean;
  onSaved: (record: R) => void;
  onClose: () => void;
  children: (errors: Record<string, string[]>) => React.ReactNode;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, start] = useTransition();
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [error, setError] = useState<string | null>(null);

  const submit = (form: HTMLFormElement) => {
    const data = new FormData(form);
    setError(null);
    start(async () => {
      try {
        const result = await save((field) => String(data.get(field) ?? ""));
        if (!result.ok) {
          setErrors(result.error.fieldErrors ?? {});
          setError(result.error.message);
          return;
        }
        toast({ variant: "success", title: savedText(result.data) });
        notifySaved();
        onSaved(result.data);
        if (refresh) router.refresh();
      } catch {
        setError(errorsMessages.INTERNAL);
      }
    });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
      title={title}
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        data-testid={`${testId}-quick-form`}
        onSubmit={(event) => {
          event.preventDefault();
          if (!pending) submit(event.currentTarget);
        }}
      >
        <ErrorSummary message={error} />
        {children(errors)}
        <DialogActions onCancel={pending ? undefined : onClose}>
          <Button type="submit" pending={pending} data-testid={`${testId}-quick-save`}>
            {actionsMessages.save}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
