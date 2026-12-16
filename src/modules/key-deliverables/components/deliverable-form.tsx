"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConflictRecoveryButton } from "@/components/ui/conflict-dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { StoredDates } from "@/components/ui/form/stored-dates";
import { useSheetFormActions } from "@/components/ui/form/use-sheet-form-actions";
import { useZodForm } from "@/components/ui/form/use-zod-form";
import { actions, confirmDelete as confirmDeleteMessages, feedback } from "@/lib/messages/common";
import { keyDeliverables } from "@/lib/messages/wbs";
import { sheetUndo } from "@/lib/undo/steps";
import type { StakeholderOption } from "@/modules/stakeholders/repository/stakeholder-options";
import { withoutPick, withPick } from "@/modules/stakeholders/stakeholder-picks";
import {
  createKeyDeliverableAction,
  deleteKeyDeliverableAction,
  updateKeyDeliverableAction,
} from "../actions";
import type { KeyDeliverableRow } from "../schemas/key-deliverable";
import {
  deliverableFormValues,
  keyDeliverableFormSchema,
  updateKeyDeliverableFormSchema,
} from "../schemas/key-deliverable-form";
import { todayUtc } from "../schemas/wbs";
import { DeliverableFormFields } from "./deliverable-form-fields";

/**
 * ONE deliverable form rendered inside the Sheet: blur + submit
 * validation against the same zod schema as the server; CONFLICT surfaces an
 * error summary with a reload affordance.
 */
export function DeliverableForm({
  projectId,
  deliverable,
  assigneeOptions,
  canAddStakeholder,
  canEdit,
  canDelete,
  isExternal = false,
  focusField = null,
  onDone,
  closeRequestRef,
}: {
  projectId: number;
  deliverable?: KeyDeliverableRow;
  assigneeOptions: StakeholderOption[];
  canAddStakeholder: boolean;
  canEdit: boolean;
  canDelete: boolean;
  isExternal?: boolean;
  /** The field the caret starts in — the WBS editor's Assignees… command opens the form on it. */
  focusField?: "assignees" | null;
  onDone: () => void;
  closeRequestRef?: { current: (() => void) | null };
}) {
  const schema = deliverable ? updateKeyDeliverableFormSchema : keyDeliverableFormSchema;
  const form = useZodForm(schema);
  /** A parent's dates come from its sub-items (ADR-0027); the form shows them, read-only. */
  const rolledUp = deliverable?.HasChildren === true;
  /** A milestone is one day (ADR-0046): one date field, and the proc derives the end from it. */
  const milestone = deliverable?.IsMilestone === true;
  const subItems = deliverable?.SubItemCount ?? 0;
  const deliverableName = deliverable
    ? (deliverable.KeyRequirement ??
      keyDeliverables.deliverableFallback(deliverable.KeyDeliverableId))
    : "";
  const [defaultStart] = useState(todayUtc);

  const initialAssignees = useMemo(() => deliverable?.Assignees ?? [], [deliverable]);
  // Multi-assignee state — initialised from the row's Assignees array.
  const [selectedAssignees, setSelectedAssignees] =
    useState<{ id: number; name: string }[]>(initialAssignees);
  const [assigneesDirty, setAssigneesDirty] = useState(false);

  const recordKey = deliverable?.KeyDeliverableId ?? "new";
  const serverKey = deliverable ? `${deliverable.KeyDeliverableId}:${deliverable.RowVer}` : "new";
  const resetLocal = useCallback(() => {
    setSelectedAssignees(initialAssignees);
    setAssigneesDirty(false);
  }, [initialAssignees]);

  const {
    pending,
    summary,
    conflict,
    recovery,
    confirmDelete,
    setConfirmDelete,
    onSubmit,
    onDelete,
    markDirty,
    showUnsaved,
    setShowUnsaved,
    requestClose,
    discardAndNavigate,
    formKey,
    shownRowVer,
  } = useSheetFormActions({
    isEdit: deliverable !== undefined,
    onSuccess: onDone,
    form,
    dirty: assigneesDirty,
    onClean: resetLocal,
    recordKey,
    serverKey,
    rowVer: deliverable?.RowVer ?? 0,
    createAction: createKeyDeliverableAction,
    copy: { name: deliverableName, identity: ["keyDeliverableId", "rowVer"] },
    updateAction: updateKeyDeliverableAction,
    deleteAction: (rowVer: number) =>
      deliverable
        ? deleteKeyDeliverableAction({
            keyDeliverableId: deliverable.KeyDeliverableId,
            rowVer,
          })
        : Promise.resolve({
            ok: false as const,
            error: { code: "NOT_FOUND" as const, message: "" },
          }),
    undo: sheetUndo<KeyDeliverableRow>({
      moduleKey: "key-deliverables",
      idOf: (row) => row.KeyDeliverableId,
      nameOf: (row) => row.KeyRequirement,
      before: deliverable ?? null,
      toFormValues: deliverableFormValues,
      update: updateKeyDeliverableAction,
      create: createKeyDeliverableAction,
      remove: (row) =>
        deleteKeyDeliverableAction({
          keyDeliverableId: row.KeyDeliverableId,
          rowVer: row.RowVer,
        }),
    }),
  });

  useEffect(() => {
    if (!closeRequestRef) return;
    closeRequestRef.current = requestClose;
    return () => {
      closeRequestRef.current = null;
    };
  }, [closeRequestRef, requestClose]);

  const handleAdd = useCallback(
    (opt: StakeholderOption) => {
      setSelectedAssignees((prev) => withPick(prev, opt));
      setAssigneesDirty(true);
      markDirty();
    },
    [markDirty],
  );

  const handleRemove = useCallback(
    (id: number) => {
      setSelectedAssignees((prev) => withoutPick(prev, id));
      setAssigneesDirty(true);
      markDirty();
    },
    [markDirty],
  );

  return (
    <form
      key={formKey}
      noValidate
      onChange={canEdit ? markDirty : undefined}
      onBlur={canEdit ? form.onBlur : undefined}
      onSubmit={onSubmit}
      data-testid="deliverable-form"
      className="flex flex-col gap-4"
    >
      <ErrorSummary message={summary} />
      <ConflictRecoveryButton conflict={conflict} recovery={recovery} />
      <input type="hidden" name="projectId" value={projectId} />
      {deliverable ? (
        <>
          <input type="hidden" name="keyDeliverableId" value={deliverable.KeyDeliverableId} />
          <input type="hidden" name="rowVer" value={shownRowVer} />
          <StoredDates
            dates={{
              requestedDate: deliverable.RequestedDate,
              startDate: deliverable.StartDate,
              deadline: deliverable.Deadline,
            }}
          />
        </>
      ) : null}

      <DeliverableFormFields
        projectId={projectId}
        deliverable={deliverable}
        defaultStart={defaultStart}
        rolledUp={rolledUp}
        milestone={milestone}
        isExternal={isExternal}
        canEdit={canEdit}
        canAddStakeholder={canAddStakeholder}
        focusField={focusField}
        assigneeOptions={assigneeOptions}
        selectedAssignees={selectedAssignees}
        errors={form.errors}
        onAddAssignee={handleAdd}
        onRemoveAssignee={handleRemove}
      />

      <div className="flex items-center justify-between gap-3">
        <div className="flex gap-2">
          {canEdit ? (
            <Button type="submit" pending={pending} data-testid="deliverable-save">
              {actions.save}
            </Button>
          ) : null}
          <Button type="button" variant="secondary" onClick={requestClose}>
            {actions.cancel}
          </Button>
        </div>
        {deliverable && canDelete ? (
          <Button
            type="button"
            variant="danger"
            pending={pending}
            data-testid="deliverable-delete"
            onClick={() => setConfirmDelete(true)}
          >
            {actions.delete}
          </Button>
        ) : null}
      </div>

      {deliverable ? (
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title={
            subItems > 0
              ? keyDeliverables.wbs.deleteTitle(deliverableName, subItems)
              : confirmDeleteMessages.title(keyDeliverables.entity, deliverableName)
          }
          body={subItems > 0 ? keyDeliverables.wbs.deleteBody : confirmDeleteMessages.body}
          confirmLabel={actions.delete}
          onConfirm={() => onDelete(shownRowVer)}
          pending={pending}
        />
      ) : null}
      <ConfirmDialog
        open={showUnsaved}
        onOpenChange={setShowUnsaved}
        title={feedback.unsavedChangesTitle}
        body={feedback.unsavedChangesBody}
        confirmLabel={feedback.discard}
        onConfirm={discardAndNavigate}
        pending={false}
      />
    </form>
  );
}
