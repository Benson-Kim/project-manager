"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useSingleSave } from "@/components/ui/form/use-single-save";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { ConflictRecoveryButton } from "@/components/ui/conflict-dialog";
import type { ConflictRecovery } from "@/components/ui/conflict-recovery";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { Sheet } from "@/components/ui/dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { useFormRecovery } from "@/components/ui/form/use-form-recovery";
import { useUnsavedChangesGuard } from "@/components/ui/form/use-unsaved-changes-guard";
import { useZodForm } from "@/components/ui/form/use-zod-form";
import { useToast } from "@/components/ui/toast";
import { usePageHistory } from "@/components/undo/page-history";
import { notifySaved } from "@/lib/cross-window";
import {
  actions,
  confirmDelete as confirmDeleteMessages,
  errors,
  feedback,
} from "@/lib/messages/common";
import { people, stakeholders } from "@/lib/messages/projects";
import { sheetUndo } from "@/lib/undo/steps";
import {
  createStakeholderAction,
  deleteStakeholderAction,
  updateStakeholderAction,
} from "../actions";
import type { StakeholderRow } from "../schemas/stakeholder";
import {
  stakeholderFormSchema,
  stakeholderFormValues,
  updateStakeholderFormSchema,
} from "../schemas/stakeholder-form";
import { StakeholderDeleteUsage, type DeleteUsageState } from "./stakeholder-delete-usage";
import { StakeholderFormSections } from "./stakeholder-form-sections";
import type { TeamCandidateDetails } from "../repository/stakeholder-options";
import { TeamMemberFill } from "./team-member-fill";
import { fullName } from "./stakeholders-view";

/**
 * Stakeholder detail/edit sheet (default pattern): edit is the
 * default content, URL-synced via ?id= (numeric id or "new"); closing clears
 * the param and returns focus to the opener row. Project scope comes from the
 * route — projectId travels as a hidden field.
 *
 * Dirty-form guard: closing the sheet while edits are pending shows an
 * unsaved-changes confirmation before discarding (PR-003 fix).
 */
export function StakeholderSheet({
  stakeholder,
  isNew,
  projectId,
  canEdit,
  canDelete,
}: {
  stakeholder: StakeholderRow | null;
  isNew: boolean;
  projectId: number;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const router = useRouter();
  const { update } = useListUrlState();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const pageHistory = usePageHistory();
  const undoStep = sheetUndo<StakeholderRow>({
    moduleKey: "stakeholders",
    idOf: (row) => row.StakeholderId,
    nameOf: (row) => row.FirstName,
    before: stakeholder,
    toFormValues: stakeholderFormValues,
    update: updateStakeholderAction,
    create: createStakeholderAction,
    remove: (row) =>
      deleteStakeholderAction({ stakeholderId: row.StakeholderId, rowVer: row.RowVer }),
  });
  const schema = stakeholder ? updateStakeholderFormSchema : stakeholderFormSchema;
  const form = useZodForm(schema);
  const [pending, startTransition] = useSingleSave();
  const [summary, setSummary] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [usage, setUsage] = useState<DeleteUsageState>({ total: null, reassignTo: null });
  const [needsReplacement, setNeedsReplacement] = useState(false);
  const onUsage = useCallback((next: DeleteUsageState) => {
    setUsage(next);
    setNeedsReplacement(false);
  }, []);
  const [prefill, setPrefill] = useState<TeamCandidateDetails | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [showUnsaved, setShowUnsaved] = useState(false);
  const recordKey = stakeholder ? stakeholder.StakeholderId : isNew ? "new" : "closed";
  const serverKey = stakeholder
    ? `${stakeholder.StakeholderId}:${stakeholder.RowVer}`
    : isNew
      ? "new"
      : "closed";
  const [shownRecordKey, setShownRecordKey] = useState(recordKey);
  const [shownServerKey, setShownServerKey] = useState(serverKey);
  const [shownRowVer, setShownRowVer] = useState(stakeholder?.RowVer ?? 0);
  const [formSeq, setFormSeq] = useState(0);
  const pendingNavRef = useRef<(() => void) | null>(null);
  const { markClean } = useUnsavedChangesGuard(isDirty);

  if (shownRecordKey !== recordKey) {
    setShownRecordKey(recordKey);
    setPrefill(null);
    setShownServerKey(serverKey);
    setShownRowVer(stakeholder?.RowVer ?? 0);
    setIsDirty(false);
    setShowUnsaved(false);
    setSummary(null);
    setConflict(false);
    form.reset();
    setFormSeq((seq) => seq + 1);
  } else if (shownServerKey !== serverKey && !isDirty) {
    setShownServerKey(serverKey);
    setShownRowVer(stakeholder?.RowVer ?? 0);
    setShowUnsaved(false);
    setSummary(null);
    setConflict(false);
    form.reset();
    setFormSeq((seq) => seq + 1);
  }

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
    setShownRowVer(stakeholder?.RowVer ?? 0);
    setFormSeq((seq) => seq + 1);
    router.refresh();
  };

  const { track, recovery: baseRecovery } = useFormRecovery({
    name: stakeholder ? fullName(stakeholder) : stakeholders.newStakeholder,
    identity: ["stakeholderId", "rowVer"],
    create: createStakeholderAction,
    onCreated: () => {
      markClean();
      setConflict(false);
      setSummary(null);
      close();
    },
  });
  const recovery: ConflictRecovery = { ...baseRecovery, discard: reloadAfterConflict };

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
        const result = stakeholder
          ? await updateStakeholderAction(data)
          : await createStakeholderAction(data);
        if (result.ok) {
          const step = undoStep(result.data, data, pageHistory.book);
          if (step) pageHistory.record(step);
          toast({
            variant: "success",
            title: stakeholder ? feedback.saved : feedback.created,
          });
          announce(stakeholder ? feedback.saved : feedback.created);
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
    if (!stakeholder || usage.total === null) return;
    if (usage.total > 0 && usage.reassignTo === null) {
      setNeedsReplacement(true);
      return;
    }
    startTransition(async () => {
      try {
        const result = await deleteStakeholderAction({
          stakeholderId: stakeholder.StakeholderId,
          rowVer: shownRowVer,
          reassignToStakeholderId: usage.reassignTo,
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

  const open = isNew || stakeholder !== null;

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!next) requestClose();
        }}
        title={stakeholder ? fullName(stakeholder) : stakeholders.newStakeholder}
      >
        <form
          key={`${recordKey}:${formSeq}`}
          ref={track}
          noValidate
          onBlur={canEdit ? form.onBlur : undefined}
          onSubmit={onSubmit}
          data-testid="stakeholder-form"
          className="flex flex-col gap-5"
          onChange={canEdit ? () => setIsDirty(true) : undefined}
        >
          <ErrorSummary message={summary} />
          <ConflictRecoveryButton conflict={conflict} recovery={recovery} />
          {/* Project scope always comes from the route */}
          <input type="hidden" name="projectId" value={stakeholder?.ProjectId ?? projectId} />
          {stakeholder ? (
            <>
              <input type="hidden" name="stakeholderId" value={stakeholder.StakeholderId} />
              <input type="hidden" name="rowVer" value={shownRowVer} />
            </>
          ) : null}

          {!stakeholder && isNew && canEdit ? (
            <TeamMemberFill projectId={projectId} onFill={setPrefill} />
          ) : null}
          <StakeholderFormSections
            key={prefill?.personId ?? "typed"}
            prefill={stakeholder ? null : prefill}
            stakeholder={stakeholder}
            canEdit={canEdit}
            errors={form.errors}
          />

          <div className="flex flex-wrap items-center gap-2 py-2">
            {canEdit ? (
              <Button type="submit" pending={pending} data-testid="stakeholder-save">
                {actions.save}
              </Button>
            ) : null}
            <Button type="button" variant="secondary" onClick={requestClose}>
              {actions.cancel}
            </Button>
            {stakeholder && canDelete ? (
              <Button
                type="button"
                variant="danger"
                data-testid="stakeholder-delete"
                onClick={() => setConfirmDelete(true)}
              >
                {actions.delete}
              </Button>
            ) : null}
          </div>
        </form>

        {stakeholder ? (
          <ConfirmDialog
            open={confirmDelete}
            onOpenChange={setConfirmDelete}
            title={confirmDeleteMessages.title(stakeholders.entity, fullName(stakeholder))}
            body={confirmDeleteMessages.body}
            confirmLabel={actions.delete}
            onConfirm={onDelete}
            pending={pending}
          >
            {confirmDelete ? (
              <StakeholderDeleteUsage
                stakeholderId={stakeholder.StakeholderId}
                projectId={projectId}
                disabled={pending}
                onChange={onUsage}
              />
            ) : null}
            {needsReplacement ? (
              <p className="mt-2 text-sm text-danger" role="alert">
                {people.stakeholderDelete.pickFirst}
              </p>
            ) : null}
          </ConfirmDialog>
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
