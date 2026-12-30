"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { useSingleSave } from "@/components/ui/form/use-single-save";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { ConflictRecoveryButton } from "@/components/ui/conflict-dialog";
import type { ConflictRecovery } from "@/components/ui/conflict-recovery";
import { useFormRecovery } from "@/components/ui/form/use-form-recovery";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Sheet } from "@/components/ui/dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Input, Textarea } from "@/components/ui/form/inputs";
import { useUnsavedChangesGuard } from "@/components/ui/form/use-unsaved-changes-guard";
import { useZodForm } from "@/components/ui/form/use-zod-form";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";

import { useToast } from "@/components/ui/toast";
import {
  actions,
  confirmDelete as confirmDeleteMessages,
  errors,
  feedback,
} from "@/lib/messages/common";
import { keywords } from "@/lib/messages/projects";
import { type KeywordRow } from "../schemas/keyword";
import { keywordFormSchema, updateKeywordFormSchema } from "../schemas/keyword-form";
import { createKeywordAction, deleteKeywordAction, updateKeywordAction } from "../actions";
import { notifySaved } from "@/lib/cross-window";

/**
 * Keyword detail/edit sheet  default pattern): URL-synced via ?id=
 * (numeric id or "new"); closing clears the param. Project scope travels as a
 * hidden field .
 */
export function KeywordSheet({
  keyword,
  isNew,
  projectId,
  canEdit,
  canDelete,
}: {
  keyword: KeywordRow | null;
  isNew: boolean;
  projectId: number;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const router = useRouter();
  const { update } = useListUrlState();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const schema = keyword ? updateKeywordFormSchema : keywordFormSchema;
  const form = useZodForm(schema);
  const [pending, startTransition] = useSingleSave();
  const [summary, setSummary] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const recordKey = keyword ? keyword.KeywordId : isNew ? "new" : "closed";
  const serverKey = keyword ? `${keyword.KeywordId}:${keyword.RowVer}` : isNew ? "new" : "closed";
  const [shownRecordKey, setShownRecordKey] = useState(recordKey);
  const [shownServerKey, setShownServerKey] = useState(serverKey);
  const [shownRowVer, setShownRowVer] = useState(keyword?.RowVer ?? 0);
  const [formSeq, setFormSeq] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [showUnsaved, setShowUnsaved] = useState(false);
  const pendingNavRef = useRef<(() => void) | null>(null);
  const { markClean } = useUnsavedChangesGuard(isDirty);

  if (shownRecordKey !== recordKey) {
    setShownRecordKey(recordKey);
    setShownServerKey(serverKey);
    setShownRowVer(keyword?.RowVer ?? 0);
    setIsDirty(false);
    setShowUnsaved(false);
    setSummary(null);
    setConflict(false);
    form.reset();
    setFormSeq((seq) => seq + 1);
  } else if (shownServerKey !== serverKey && !isDirty) {
    setShownServerKey(serverKey);
    setShownRowVer(keyword?.RowVer ?? 0);
    setShowUnsaved(false);
    setSummary(null);
    setConflict(false);
    form.reset();
    setFormSeq((seq) => seq + 1);
  }

  // Intercept same-document navigations (e.g. browser Back) when form is dirty (C11-7).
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

  const close = () => {
    markClean();
    setIsDirty(false);
    setShowUnsaved(false);
    update({ id: null });
  };

  const reloadAfterConflict = () => {
    markClean();
    setIsDirty(false);
    setShowUnsaved(false);
    setConflict(false);
    setSummary(null);
    form.reset();
    setShownServerKey(serverKey);
    setShownRowVer(keyword?.RowVer ?? 0);
    setFormSeq((seq) => seq + 1);
    router.refresh();
  };

  const { track, recovery: baseRecovery } = useFormRecovery({
    name: keyword?.Keyword ?? keywords.newKeyword,
    identity: ["keywordId", "rowVer"],
    create: createKeywordAction,
    onCreated: () => {
      markClean();
      setConflict(false);
      setSummary(null);
      close();
    },
  });
  const recovery: ConflictRecovery = { ...baseRecovery, discard: reloadAfterConflict };

  const discardAndNavigate = () => {
    const resume = pendingNavRef.current;
    pendingNavRef.current = null;
    close();
    resume?.();
  };

  const requestClose = () => {
    pendingNavRef.current = null;
    if (isDirty) {
      setShowUnsaved(true);
    } else {
      close();
    }
  };

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formEl = e.currentTarget;
    track(formEl);
    if (!form.validate(formEl)) {
      setSummary(errors.summaryTitle);
      return;
    }
    setSummary(null);
    setConflict(false);
    const data = new FormData(formEl);
    startTransition(async () => {
      try {
        const result = keyword ? await updateKeywordAction(data) : await createKeywordAction(data);
        if (result.ok) {
          toast({
            variant: "success",
            title: keyword ? feedback.saved : feedback.created,
          });
          announce(keyword ? feedback.saved : feedback.created);
          close();
          router.refresh();
          notifySaved();
        } else {
          form.applyResult(result);
          setSummary(result.error.message);
          if (result.error.code === "CONFLICT") setConflict(true);
        }
      } catch {
        setSummary(errors.INTERNAL);
      }
    });
  };

  const onDelete = () => {
    if (!keyword) return;
    startTransition(async () => {
      try {
        const result = await deleteKeywordAction({
          keywordId: keyword.KeywordId,
          rowVer: shownRowVer,
        });
        setConfirmDelete(false);
        if (result.ok) {
          toast({ variant: "success", title: feedback.deleted });
          announce(feedback.deleted);
          close();
          router.refresh();
          notifySaved();
        } else {
          setSummary(result.error.message);
          if (result.error.code === "CONFLICT") setConflict(true);
        }
      } catch {
        setConfirmDelete(false);
        setSummary(errors.INTERNAL);
      }
    });
  };

  const open = isNew || keyword !== null;

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!next) requestClose();
        }}
        title={keyword ? keyword.Keyword : keywords.newKeyword}
      >
        <form
          key={`${recordKey}:${formSeq}`}
          ref={track}
          noValidate
          onBlur={canEdit ? form.onBlur : undefined}
          onSubmit={onSubmit}
          data-testid="keyword-form"
          className="flex flex-col gap-5"
        >
          <ErrorSummary message={summary} />
          <ConflictRecoveryButton conflict={conflict} recovery={recovery} />
          <input type="hidden" name="projectId" value={keyword?.ProjectId ?? projectId} />
          {keyword ? (
            <>
              <input type="hidden" name="keywordId" value={keyword.KeywordId} />
              <input type="hidden" name="rowVer" value={shownRowVer} />
            </>
          ) : null}

          <fieldset
            disabled={!canEdit}
            className="flex flex-col gap-5"
            onChange={() => setIsDirty(true)}
          >
            <Field label={keywords.keyword} name="keyword" errors={form.errors.keyword}>
              <Input name="keyword" defaultValue={keyword?.Keyword ?? ""} />
            </Field>
            <Field label={keywords.definition} name="definition" errors={form.errors.definition}>
              <Textarea name="definition" rows={3} defaultValue={keyword?.Definition ?? ""} />
            </Field>
          </fieldset>

          <div className="flex flex-wrap items-center gap-2 py-2">
            {canEdit ? (
              <Button type="submit" pending={pending} data-testid="keyword-save">
                {actions.save}
              </Button>
            ) : null}
            <Button type="button" variant="secondary" onClick={requestClose}>
              {actions.cancel}
            </Button>
            {keyword && canDelete ? (
              <Button
                type="button"
                variant="danger"
                data-testid="keyword-delete"
                onClick={() => setConfirmDelete(true)}
              >
                {actions.delete}
              </Button>
            ) : null}
          </div>
        </form>

        {keyword ? (
          <ConfirmDialog
            open={confirmDelete}
            onOpenChange={setConfirmDelete}
            title={confirmDeleteMessages.title(keywords.entity, keyword.Keyword)}
            body={confirmDeleteMessages.body}
            confirmLabel={actions.delete}
            onConfirm={onDelete}
            pending={pending}
          />
        ) : null}
      </Sheet>
      <ConfirmDialog
        open={showUnsaved}
        onOpenChange={setShowUnsaved}
        title={feedback.unsavedChangesTitle}
        body={feedback.unsavedChangesBody}
        confirmLabel={feedback.discard}
        onConfirm={discardAndNavigate}
        pending={false}
      />
    </>
  );
}
