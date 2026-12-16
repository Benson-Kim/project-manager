"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { ActionResult } from "@/lib/action";
import { messages } from "@/lib/messages";
import { useAnnouncer } from "@/components/ui/announcer";
import { useToast } from "@/components/ui/toast";
import { useUnsavedChangesGuard } from "@/components/ui/form/use-unsaved-changes-guard";
import type { UndoStep } from "@/lib/undo/history";
import type { VersionBook } from "@/lib/undo/steps";
import { usePageHistory } from "@/components/undo/page-history";
import type { useZodForm } from "./use-zod-form";
import { useFormRecovery } from "./use-form-recovery";
import { notifySaved } from "@/lib/cross-window";

type ZodFormHandle = ReturnType<typeof useZodForm>;

/**
 * Shared form-action plumbing for Sheet components:
 *   - handles pending state
 *   - confirms a save or delete with a success toast and an announcement (ADR-0008)
 *   - shows the error summary when client-side validation fails
 *   - maps action errors → form.setErrors / summary message
 *   - surfaces a CONFLICT with the shared recovery choices (download, save as new, reload)
 *   - wires the delete confirmation flow
 *
 * Usage: destructure the returned values and wire them to buttons / ConfirmDialog.
 */
export function useSheetFormActions<TCreate, TUpdate, TDelete = void>({
  isEdit,
  onSuccess,
  form,
  createAction,
  updateAction,
  deleteAction,
  undo,
  copy,
}: {
  isEdit: boolean;
  onSuccess: () => void;
  form: ZodFormHandle;
  createAction: (data: FormData) => Promise<ActionResult<TCreate>>;
  updateAction: (data: FormData) => Promise<ActionResult<TUpdate>>;
  deleteAction: (args: TDelete) => Promise<ActionResult<unknown>>;
  /** The save as a page undo step (ADR-0063), from what it saved and the form it sent. */
  undo?: (saved: TCreate | TUpdate, data: FormData, book: VersionBook) => UndoStep | null;
  /**
   * How a refused edit is kept: the record's name for the downloaded copy and the fields that
   * make the form this record. "Save as new copy" goes through createAction unless `canCreate`
   * is false.
   */
  copy?: { name: string; identity: readonly string[]; canCreate?: boolean };
}) {
  const pageHistory = usePageHistory();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [summary, setSummary] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [showUnsaved, setShowUnsaved] = useState(false);
  const pendingNavRef = useRef<(() => void) | null>(null);
  const { markClean } = useUnsavedChangesGuard(isDirty);
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const { track, recovery } = useFormRecovery({
    name: copy?.name ?? messages.conflictRecovery.record,
    identity: copy?.identity ?? [],
    create: copy && copy.canCreate !== false ? createAction : undefined,
    onCreated: () => {
      markClean();
      setIsDirty(false);
      setConflict(false);
      setSummary(null);
      onSuccess();
    },
  });

  useEffect(() => {
    function handleBeforeNavigate(e: Event) {
      if (!isDirty) return;
      e.preventDefault();
      const detail =
        e instanceof CustomEvent ? (e.detail as { resume?: unknown } | undefined) : undefined;
      pendingNavRef.current =
        typeof detail?.resume === "function" ? (detail.resume as () => void) : null;
      setShowUnsaved(true);
    }
    window.addEventListener("before-navigate", handleBeforeNavigate);
    return () => window.removeEventListener("before-navigate", handleBeforeNavigate);
  }, [isDirty]);

  const markDirty = useCallback(() => setIsDirty(true), []);

  const closeClean = useCallback(() => {
    markClean();
    setIsDirty(false);
    setShowUnsaved(false);
    onSuccess();
  }, [markClean, onSuccess]);

  const requestClose = useCallback(() => {
    pendingNavRef.current = null;
    if (isDirty) setShowUnsaved(true);
    else closeClean();
  }, [isDirty, closeClean]);

  const discardAndNavigate = useCallback(() => {
    const resume = pendingNavRef.current;
    pendingNavRef.current = null;
    closeClean();
    resume?.();
  }, [closeClean]);
  const confirm = useCallback(
    (title: string) => {
      toast({ variant: "success", title });
      announce(title);
    },
    [toast, announce],
  );

  const onSubmit = useCallback(
    (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const formElement = e.currentTarget;
      track(formElement);
      const valid = form.validate(formElement);
      if (!valid) {
        setSummary(messages.errors.summaryTitle);
        return;
      }

      const data = new FormData(formElement);
      startTransition(async () => {
        setSummary(null);
        setConflict(false);
        let result: ActionResult<TCreate | TUpdate>;
        try {
          result = isEdit ? await updateAction(data) : await createAction(data);
        } catch {
          setSummary(messages.errors.INTERNAL);
          return;
        }

        if (result.ok) {
          markClean();
          setIsDirty(false);
          const step = undo?.(result.data, data, pageHistory.book);
          if (step) pageHistory.record(step);
          confirm(isEdit ? messages.feedback.saved : messages.feedback.created);
          onSuccess();
          router.refresh();
          notifySaved();
        } else {
          const { code, message } = result.error;
          if (code === "CONFLICT") {
            setConflict(true);
            setSummary(messages.errors.CONFLICT);
          } else if (code === "VALIDATION") {
            form.applyResult(result);
            setSummary(messages.errors.summaryTitle);
          } else {
            setSummary(message ?? messages.errors.INTERNAL);
          }
        }
      });
    },
    [
      isEdit,
      createAction,
      updateAction,
      onSuccess,
      form,
      router,
      confirm,
      undo,
      pageHistory,
      track,
      markClean,
    ],
  );

  const onDelete = useCallback(
    (args: TDelete) => {
      startTransition(async () => {
        setSummary(null);
        let result: ActionResult<unknown>;
        try {
          result = await deleteAction(args);
        } catch {
          setConfirmDelete(false);
          setSummary(messages.errors.INTERNAL);
          return;
        }
        if (result.ok) {
          markClean();
          setIsDirty(false);
          setConfirmDelete(false);
          confirm(messages.feedback.deleted);
          onSuccess();
          router.refresh();
          notifySaved();
        } else {
          setConfirmDelete(false);
          setSummary(result.error.message ?? messages.errors.INTERNAL);
        }
      });
    },
    [deleteAction, onSuccess, router, confirm, markClean],
  );

  return {
    pending,
    summary,
    conflict,
    recovery,
    track,
    confirmDelete,
    setConfirmDelete,
    onSubmit,
    onDelete,
    isDirty,
    markDirty,
    markClean,
    showUnsaved,
    setShowUnsaved,
    requestClose,
    discardAndNavigate,
  };
}
