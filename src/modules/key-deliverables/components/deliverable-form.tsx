"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConflictRecoveryButton } from "@/components/ui/conflict-dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { StoredDates } from "@/components/ui/form/stored-dates";
import { DatePicker, Input, Textarea } from "@/components/ui/form/inputs";
import { ListSelect } from "@/components/ui/form/list-select";
import { VisibilitySelect } from "@/components/ui/form/visibility-select";
import { useSheetFormActions } from "@/components/ui/form/use-sheet-form-actions";
import { useZodForm } from "@/components/ui/form/use-zod-form";
import { messages } from "@/lib/messages";
import { sheetUndo } from "@/lib/undo/steps";
import { toDateInput } from "@/lib/format";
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
import { StakeholderMultiSelect } from "@/modules/stakeholders/components/stakeholder-picker";
import type { StakeholderOption } from "@/modules/stakeholders/repository/stakeholder-options";
import { withoutPick, withPick } from "@/modules/stakeholders/stakeholder-picks";
import { todayUtc } from "../schemas/wbs";

/**
 * ONE deliverable form rendered inside the Sheet: blur + submit
 * validation against the same zod schema as the server; CONFLICT surfaces an
 * error summary with a reload affordance.
 */
function numberText(value: number | null | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}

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
      messages.keyDeliverables.deliverableFallback(deliverable.KeyDeliverableId))
    : "";
  const [defaultStart] = useState(todayUtc);

  // Multi-assignee state — initialised from the row's Assignees array.
  const [selectedAssignees, setSelectedAssignees] = useState<{ id: number; name: string }[]>(
    () => deliverable?.Assignees ?? [],
  );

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
  } = useSheetFormActions({
    isEdit: deliverable !== undefined,
    onSuccess: onDone,
    form,
    createAction: createKeyDeliverableAction,
    copy: { name: deliverableName, identity: ["keyDeliverableId", "rowVer"] },
    updateAction: updateKeyDeliverableAction,
    deleteAction: () =>
      deliverable
        ? deleteKeyDeliverableAction({
            keyDeliverableId: deliverable.KeyDeliverableId,
            rowVer: deliverable.RowVer,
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
      markDirty();
    },
    [markDirty],
  );

  const handleRemove = useCallback(
    (id: number) => {
      setSelectedAssignees((prev) => withoutPick(prev, id));
      markDirty();
    },
    [markDirty],
  );

  return (
    <form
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
          <input type="hidden" name="rowVer" value={deliverable.RowVer} />
          <StoredDates
            dates={{
              requestedDate: deliverable.RequestedDate,
              startDate: deliverable.StartDate,
              deadline: deliverable.Deadline,
            }}
          />
        </>
      ) : null}

      <fieldset disabled={!canEdit} className="flex flex-col gap-4">
        <Field
          label={messages.keyDeliverables.deliverable}
          name="keyRequirement"
          errors={form.errors.keyRequirement}
        >
          <Textarea name="keyRequirement" defaultValue={deliverable?.KeyRequirement ?? ""} />
        </Field>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label={
              milestone
                ? messages.keyDeliverables.milestoneDate
                : rolledUp
                  ? messages.keyDeliverables.rolledUp(messages.keyDeliverables.startDate)
                  : messages.keyDeliverables.startDate
            }
            name="startDate"
            errors={form.errors.startDate}
          >
            <DatePicker
              name="startDate"
              readOnly={rolledUp}
              defaultValue={toDateInput(deliverable ? deliverable.StartDate : defaultStart)}
            />
          </Field>
          {milestone ? null : (
            <Field
              label={
                rolledUp
                  ? messages.keyDeliverables.rolledUp(messages.keyDeliverables.deadline)
                  : messages.keyDeliverables.deadline
              }
              name="deadline"
              errors={form.errors.deadline}
            >
              <DatePicker
                name="deadline"
                readOnly={rolledUp}
                defaultValue={toDateInput(deliverable?.Deadline)}
              />
            </Field>
          )}
          <Field
            label={messages.keyDeliverables.requestedDate}
            name="requestedDate"
            errors={form.errors.requestedDate}
          >
            <DatePicker
              name="requestedDate"
              defaultValue={toDateInput(deliverable?.RequestedDate)}
            />
          </Field>
          {/* No stored-date pair: an actual date may fall either side of the one it was
              aimed at, so there is no order for the form to check. */}
          <Field
            label={messages.keyDeliverables.actualDate}
            name="actualDate"
            errors={form.errors.actualDate}
          >
            <DatePicker name="actualDate" defaultValue={toDateInput(deliverable?.ActualDate)} />
          </Field>
          <Field label={messages.keyDeliverables.status} name="status" errors={form.errors.status}>
            <ListSelect
              list="key-deliverable.status"
              current={deliverable?.Status}
              name="status"
              defaultValue={deliverable?.Status ?? ""}
            >
              <option value="">{messages.projects.none}</option>
            </ListSelect>
          </Field>
          <Field
            label={messages.keyDeliverables.priority}
            name="priority"
            errors={form.errors.priority}
          >
            <ListSelect
              list="key-deliverable.priority"
              current={deliverable?.Priority}
              name="priority"
              defaultValue={deliverable?.Priority ?? ""}
            >
              <option value="">{messages.projects.none}</option>
            </ListSelect>
          </Field>
          {rolledUp ? null : (
            <>
              <Field
                label={messages.keyDeliverables.schedule.percentComplete}
                name="percentComplete"
                errors={form.errors.percentComplete}
              >
                <Input
                  name="percentComplete"
                  inputMode="decimal"
                  placeholder={messages.keyDeliverables.schedule.notStated}
                  defaultValue={numberText(deliverable?.PercentComplete)}
                />
              </Field>
              <Field
                label={messages.keyDeliverables.schedule.plannedHours}
                name="plannedHours"
                errors={form.errors.plannedHours}
              >
                <Input
                  name="plannedHours"
                  inputMode="decimal"
                  defaultValue={numberText(deliverable?.PlannedHours)}
                />
              </Field>
            </>
          )}
          <Field
            label={messages.visibility.label}
            name="visibilityScope"
            errors={form.errors.visibilityScope}
          >
            <VisibilitySelect
              name="visibilityScope"
              defaultValue={deliverable?.VisibilityScope ?? "Shared"}
              isExternal={isExternal}
              testId="deliverable-visibility"
            />
          </Field>
        </div>

        <Field label={messages.keyDeliverables.assignees} name="assigneeIds[]">
          <StakeholderMultiSelect
            projectId={projectId}
            canAdd={canAddStakeholder}
            options={assigneeOptions}
            selected={selectedAssignees}
            disabled={!canEdit}
            inputName="assigneeIds[]"
            removeLabel={messages.keyDeliverables.removeAssignee}
            emptyPlaceholder={messages.keyDeliverables.unassigned}
            autoFocus={focusField === "assignees" && canEdit}
            onAdd={handleAdd}
            onRemove={handleRemove}
          />
        </Field>
      </fieldset>

      <div className="flex items-center justify-between gap-3">
        <div className="flex gap-2">
          {canEdit ? (
            <Button type="submit" pending={pending} data-testid="deliverable-save">
              {messages.actions.save}
            </Button>
          ) : null}
          <Button type="button" variant="secondary" onClick={requestClose}>
            {messages.actions.cancel}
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
            {messages.actions.delete}
          </Button>
        ) : null}
      </div>

      {deliverable ? (
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title={
            subItems > 0
              ? messages.keyDeliverables.wbs.deleteTitle(deliverableName, subItems)
              : messages.confirmDelete.title(messages.keyDeliverables.entity, deliverableName)
          }
          body={
            subItems > 0 ? messages.keyDeliverables.wbs.deleteBody : messages.confirmDelete.body
          }
          confirmLabel={messages.actions.delete}
          onConfirm={onDelete}
          pending={pending}
        />
      ) : null}
      <ConfirmDialog
        open={showUnsaved}
        onOpenChange={setShowUnsaved}
        title={messages.feedback.unsavedChangesTitle}
        body={messages.feedback.unsavedChangesBody}
        confirmLabel={messages.feedback.discard}
        onConfirm={discardAndNavigate}
        pending={false}
      />
    </form>
  );
}
