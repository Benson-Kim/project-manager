"use client";

import { Button } from "@/components/ui/button";
import { ConflictRecoveryButton } from "@/components/ui/conflict-dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Sheet } from "@/components/ui/dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Input, Textarea } from "@/components/ui/form/inputs";
import { useSheetFormActions } from "@/components/ui/form/use-sheet-form-actions";
import { useZodForm } from "@/components/ui/form/use-zod-form";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import {
  actions,
  app,
  confirmDelete as confirmDeleteMessages,
  feedback,
} from "@/lib/messages/common";
import { objectives } from "@/lib/messages/projects";
import type { ObjectiveRow } from "../schemas/objective";
import { objectiveFormSchema, updateObjectiveFormSchema } from "../schemas/objective-form";
import { createObjectiveAction, deleteObjectiveAction, updateObjectiveAction } from "../actions";
import { RichTextEditor } from "@/components/ui/rich-text/rich-text-editor";

/**
 * Objective detail/edit sheet (default pattern): URL-synced via ?id=
 * (numeric id or "new"); closing clears the param. Project scope travels
 * as a hidden field.
 */
export function ObjectiveSheet({
  objective,
  isNew,
  projectId,
  canEdit,
  canDelete,
}: {
  objective: ObjectiveRow | null;
  isNew: boolean;
  projectId: number;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const { update } = useListUrlState();
  const schema = objective ? updateObjectiveFormSchema : objectiveFormSchema;
  const form = useZodForm(schema);

  const close = () => update({ id: null });

  const recordKey = objective ? objective.ObjectiveId : isNew ? "new" : "closed";
  const serverKey = objective
    ? `${objective.ObjectiveId}:${objective.RowVer}`
    : isNew
      ? "new"
      : "closed";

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
    isEdit: objective !== null,
    onSuccess: close,
    form,
    recordKey,
    serverKey,
    rowVer: objective?.RowVer ?? 0,
    createAction: createObjectiveAction,
    copy: {
      name: objective?.ObjectiveText ?? objectives.newObjective,
      identity: ["objectiveId", "rowVer"],
    },
    updateAction: updateObjectiveAction,
    deleteAction: ({ objectiveId, rowVer }: { objectiveId: number; rowVer: number }) =>
      deleteObjectiveAction({ objectiveId, rowVer }),
  });

  const open = isNew || objective !== null;

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!next) requestClose();
        }}
        title={objective ? (objective.ObjectiveText ?? app.untitled) : objectives.newObjective}
      >
        <form
          key={formKey}
          noValidate
          onChange={canEdit ? markDirty : undefined}
          onBlur={canEdit ? form.onBlur : undefined}
          onSubmit={onSubmit}
          data-testid="objective-form"
          className="flex flex-col gap-5"
        >
          <ErrorSummary message={summary} />
          <ConflictRecoveryButton conflict={conflict} recovery={recovery} />
          <input type="hidden" name="projectId" value={objective?.ProjectId ?? projectId} />
          {objective ? (
            <>
              <input type="hidden" name="objectiveId" value={objective.ObjectiveId} />
              <input type="hidden" name="rowVer" value={shownRowVer} />
            </>
          ) : null}

          <fieldset disabled={!canEdit} className="flex flex-col gap-5">
            <Field
              label={objectives.objectiveText}
              name="objectiveText"
              errors={form.errors.objectiveText}
            >
              <Textarea
                name="objectiveText"
                rows={4}
                defaultValue={objective?.ObjectiveText ?? ""}
              />
            </Field>
            <Field
              label={objectives.qMeasurable}
              name="qMeasurable"
              errors={form.errors.qMeasurable}
            >
              <Input name="qMeasurable" defaultValue={objective?.QMeasurable ?? ""} />
            </Field>
            <Field label={objectives.qSuccess} name="qSuccess" errors={form.errors.qSuccess}>
              <RichTextEditor name="qSuccess" defaultValue={objective?.QSuccess} />
            </Field>
            <Field
              label={objectives.qAlignmentStrategy}
              name="qAlignmentStrategy"
              errors={form.errors.qAlignmentStrategy}
            >
              <Input name="qAlignmentStrategy" defaultValue={objective?.QAlignmentStrategy ?? ""} />
            </Field>
          </fieldset>

          <div className="flex flex-wrap items-center gap-2 px-4 py-2">
            {canEdit ? (
              <Button type="submit" pending={pending} data-testid="objective-save">
                {actions.save}
              </Button>
            ) : null}
            <Button type="button" variant="secondary" onClick={requestClose}>
              {actions.cancel}
            </Button>
            {objective && canDelete ? (
              <Button
                type="button"
                variant="danger"
                data-testid="objective-delete"
                onClick={() => setConfirmDelete(true)}
              >
                {actions.delete}
              </Button>
            ) : null}
          </div>
        </form>

        {objective ? (
          <ConfirmDialog
            open={confirmDelete}
            onOpenChange={setConfirmDelete}
            title={confirmDeleteMessages.title(
              objectives.entity,
              objective.ObjectiveText ?? app.untitled,
            )}
            body={confirmDeleteMessages.body}
            confirmLabel={actions.delete}
            onConfirm={() => onDelete({ objectiveId: objective.ObjectiveId, rowVer: shownRowVer })}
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
