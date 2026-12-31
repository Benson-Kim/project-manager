"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { ActionResult } from "@/lib/action";
import { conflictRecovery, errors, feedback } from "@/lib/messages/common";
import { useAnnouncer } from "@/components/ui/announcer";
import { useToast } from "@/components/ui/toast";
import { useUnsavedChangesGuard } from "@/components/ui/form/use-unsaved-changes-guard";
import type { UndoStep } from "@/lib/undo/history";
import type { VersionBook } from "@/lib/undo/steps";
import { usePageHistory } from "@/components/undo/page-history";
import type { ConflictRecovery } from "@/components/ui/conflict-recovery";
import type { useZodForm } from "./use-zod-form";
import { useSingleSave } from "./use-single-save";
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
  dirty,
  onClean,
  recordKey,
  serverKey,
  rowVer,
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
  /** Optional external reactive dirty flag merged with internal dirty tracking. */
  dirty?: boolean;
  /** Optional callback invoked when state is cleared after save, delete, resync, or soft conflict reload. */
  onClean?: () => void;
  /** Identifies the active record (or "new"/"closed") so switching records resets form state. */
  recordKey?: string | number;
  /** Identifies the loaded server version (`${id}:${rowVer}`) to sync clean forms without clobbering dirty edits. */
  serverKey?: string;
  /** Current server RowVer; tracked as `shownRowVer` and frozen while dirty until reload or save. */
  rowVer?: number;
}) {
  const pageHistory = usePageHistory();
  const router = useRouter();
  const [pending, startTransition] = useSingleSave();
  const [summary, setSummary] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [showUnsaved, setShowUnsaved] = useState(false);
  const [formSeq, setFormSeq] = useState(0);
  const [shownRecordKey, setShownRecordKey] = useState(recordKey);
  const [shownServerKey, setShownServerKey] = useState(serverKey);
  const [shownRowVer, setShownRowVer] = useState(rowVer ?? 0);
  const pendingNavRef = useRef<(() => void) | null>(null);
  const effectiveDirty = Boolean(dirty) || isDirty;
  const { markClean: clearGuard } = useUnsavedChangesGuard(effectiveDirty);
  const { toast } = useToast();
  const { announce } = useAnnouncer();

  if (recordKey !== undefined && recordKey !== shownRecordKey) {
    setShownRecordKey(recordKey);
    setShownServerKey(serverKey);
    setShownRowVer(rowVer ?? 0);
    setIsDirty(false);
    setShowUnsaved(false);
    setConflict(false);
    setSummary(null);
    form.reset();
    setFormSeq((seq) => seq + 1);
    onClean?.();
  } else if (serverKey !== undefined && serverKey !== shownServerKey && !effectiveDirty) {
    setShownServerKey(serverKey);
    setShownRowVer(rowVer ?? 0);
    setShowUnsaved(false);
    setConflict(false);
    setSummary(null);
    form.reset();
    setFormSeq((seq) => seq + 1);
    onClean?.();
  }

  const markClean = useCallback(() => {
    clearGuard();
    setIsDirty(false);
    onClean?.();
  }, [clearGuard, onClean]);

  const reloadAfterConflict = useCallback(() => {
    markClean();
    setShowUnsaved(false);
    setConflict(false);
    setSummary(null);
    form.reset();
    setShownServerKey(serverKey);
    setShownRowVer(rowVer ?? 0);
    setFormSeq((seq) => seq + 1);
    router.refresh();
  }, [form, markClean, router, rowVer, serverKey]);

  const { track, recovery: baseRecovery } = useFormRecovery({
    name: copy?.name ?? conflictRecovery.record,
    identity: copy?.identity ?? [],
    create: copy && copy.canCreate !== false ? createAction : undefined,
    onCreated: () => {
      markClean();
      setConflict(false);
      setSummary(null);
      onSuccess();
    },
  });
  const recovery: ConflictRecovery = { ...baseRecovery, discard: reloadAfterConflict };

  useEffect(() => {
    function handleBeforeNavigate(e: Event) {
      if (!effectiveDirty) return;
      e.preventDefault();
      const detail =
        e instanceof CustomEvent ? (e.detail as { resume?: unknown } | undefined) : undefined;
      pendingNavRef.current =
        typeof detail?.resume === "function" ? (detail.resume as () => void) : null;
      setShowUnsaved(true);
    }
    window.addEventListener("before-navigate", handleBeforeNavigate);
    return () => window.removeEventListener("before-navigate", handleBeforeNavigate);
  }, [effectiveDirty]);

  const markDirty = useCallback(() => setIsDirty(true), []);

  const closeClean = useCallback(() => {
    markClean();
    setShowUnsaved(false);
    onSuccess();
  }, [markClean, onSuccess]);

  const requestClose = useCallback(() => {
    pendingNavRef.current = null;
    if (effectiveDirty) setShowUnsaved(true);
    else closeClean();
  }, [effectiveDirty, closeClean]);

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
        setSummary(errors.summaryTitle);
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
          setSummary(errors.notReached);
          return;
        }

        if (result.ok) {
          markClean();
          const step = undo?.(result.data, data, pageHistory.book);
          if (step) pageHistory.record(step);
          confirm(isEdit ? feedback.saved : feedback.created);
          onSuccess();
          router.refresh();
          notifySaved();
        } else {
          const { code, message } = result.error;
          if (code === "CONFLICT") {
            setConflict(true);
            setSummary(errors.CONFLICT);
          } else if (code === "VALIDATION") {
            form.applyResult(result);
            setSummary(errors.summaryTitle);
          } else {
            setSummary(message ?? errors.INTERNAL);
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
      startTransition,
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
          setSummary(errors.notReached);
          return;
        }
        if (result.ok) {
          markClean();
          setConfirmDelete(false);
          confirm(feedback.deleted);
          onSuccess();
          router.refresh();
          notifySaved();
        } else {
          setConfirmDelete(false);
          setSummary(result.error.message ?? errors.INTERNAL);
          if (result.error.code === "CONFLICT") setConflict(true);
        }
      });
    },
    [deleteAction, onSuccess, router, confirm, markClean, startTransition],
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
    isDirty: effectiveDirty,
    markDirty,
    markClean,
    showUnsaved,
    setShowUnsaved,
    requestClose,
    discardAndNavigate,
    reloadAfterConflict,
    formSeq,
    formKey: `${recordKey ?? "record"}:${formSeq}`,
    shownRowVer,
  };
}
