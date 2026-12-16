"use client";

import { useCallback, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConflictRecoveryButton } from "@/components/ui/conflict-dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { Sheet } from "@/components/ui/dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { FIELD_PAIR } from "@/components/ui/form/field-row";
import { Input, Select } from "@/components/ui/form/inputs";
import { LabelMultiSelect } from "@/components/ui/form/label-multi-select";
import { ListSelect } from "@/components/ui/form/list-select";
import { useSheetFormActions } from "@/components/ui/form/use-sheet-form-actions";
import { useZodForm } from "@/components/ui/form/use-zod-form";
import { RichTextEditor } from "@/components/ui/rich-text/rich-text-editor";
import { SharedEditorToolbar, SharedToolbarScope } from "@/components/ui/rich-text/shared-toolbar";
import { toDateInput } from "@/lib/format";
import { actions, confirmDelete as confirmDeleteMessages, feedback } from "@/lib/messages/common";
import { decisions } from "@/lib/messages/projects";
import {
  StakeholderMultiSelect,
  StakeholderSelect,
} from "@/modules/stakeholders/components/stakeholder-picker";
import type { StakeholderOption } from "@/modules/stakeholders/repository/stakeholder-options";
import {
  withoutPick,
  withPick,
  type PickedStakeholder,
} from "@/modules/stakeholders/stakeholder-picks";
import { createDecisionAction, deleteDecisionAction, updateDecisionAction } from "../actions";
import type { DecisionRow } from "../schemas/decision";
import type { DecisionOption } from "../repository/decisions";
import {
  createDecisionFormSchema,
  decisionFormValues,
  updateDecisionFormSchema,
} from "../schemas/decision-form";
import { sheetUndo } from "@/lib/undo/steps";

const M = decisions;

/**
 * Decision detail/edit sheet (ADR-0010 default pattern): URL-synced via ?id=
 * (a numeric id or "new"); closing clears the param.
 *
 * Both sets send their own hidden "set" flag, so saving here replaces the
 * impacted areas and the consulted people, while a datasheet cell edit, which
 * sends neither, leaves them as they stand (ADR-0055). The number is assigned
 * by usp_Decision_Create under the project lock, so it is shown, never typed.
 */
export function DecisionSheet({
  item,
  isNew,
  projectId,
  people,
  decisionOptions,
  canEdit,
  canDelete,
  canAddStakeholder,
  attachments,
}: {
  item: DecisionRow | null;
  isNew: boolean;
  projectId: number;
  people: StakeholderOption[];
  /** The project's other decisions, for the supersession picker. */
  decisionOptions: DecisionOption[];
  canEdit: boolean;
  canDelete: boolean;
  /** A person picker may create a stakeholder in place (stakeholders:create). */
  canAddStakeholder: boolean;
  /** The saved record's files, loaded by the page. */
  attachments?: React.ReactNode;
}) {
  const { update, searchParams } = useListUrlState();
  const close = () => update({ id: null, page: searchParams.get("page") ?? null });
  const schema = item ? updateDecisionFormSchema : createDecisionFormSchema;
  const form = useZodForm(schema);

  const initialConsulted = useMemo<PickedStakeholder[]>(
    () =>
      people
        .filter((person) => (item?.ConsultedStakeholderIds ?? []).includes(person.stakeholderId))
        .map((person) => ({ id: person.stakeholderId, name: person.name })),
    [people, item],
  );
  const [consulted, setConsulted] = useState<PickedStakeholder[]>(initialConsulted);
  const [consultedDirty, setConsultedDirty] = useState(false);
  const canAdd = canEdit && canAddStakeholder;
  const recordKey = item ? item.DecisionId : isNew ? "new" : "closed";
  const serverKey = item ? `${item.DecisionId}:${item.RowVer}` : isNew ? "new" : "closed";
  const resetConsulted = useCallback(() => {
    setConsulted(initialConsulted);
    setConsultedDirty(false);
  }, [initialConsulted]);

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
    isEdit: item !== null,
    onSuccess: close,
    form,
    dirty: consultedDirty,
    onClean: resetConsulted,
    recordKey,
    serverKey,
    rowVer: item?.RowVer ?? 0,
    createAction: createDecisionAction,
    copy: { name: item?.Title ?? M.newItem, identity: ["decisionId", "rowVer"] },
    updateAction: updateDecisionAction,
    deleteAction: (rowVer: number) =>
      item
        ? deleteDecisionAction({ decisionId: item.DecisionId, rowVer })
        : Promise.resolve({
            ok: false as const,
            error: { code: "NOT_FOUND" as const, message: "" },
          }),
    undo: sheetUndo<DecisionRow>({
      moduleKey: "decisions",
      idOf: (row) => row.DecisionId,
      nameOf: (row) => row.Title,
      before: item,
      toFormValues: decisionFormValues,
      update: updateDecisionAction,
      create: createDecisionAction,
      remove: (row) => deleteDecisionAction({ decisionId: row.DecisionId, rowVer: row.RowVer }),
    }),
  });

  const open = isNew || item !== null;

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!next) requestClose();
        }}
        title={item ? M.refWithTitle(item.DecisionNumber, item.Title) : M.newItem}
      >
        <form
          key={formKey}
          noValidate
          onChange={canEdit ? markDirty : undefined}
          onBlur={canEdit ? form.onBlur : undefined}
          onSubmit={onSubmit}
          data-testid="decision-form"
          className="flex flex-col gap-5"
        >
          <ErrorSummary message={summary} />
          <ConflictRecoveryButton conflict={conflict} recovery={recovery} />

          <input type="hidden" name="projectId" value={item?.ProjectId ?? projectId} />
          <input type="hidden" name="impactedAreasSet" value="1" />
          <input type="hidden" name="stakeholdersSet" value="1" />
          {item ? (
            <>
              <input type="hidden" name="decisionId" value={item.DecisionId} />
              <input type="hidden" name="rowVer" value={shownRowVer} />
            </>
          ) : null}

          <fieldset disabled={!canEdit} className="flex flex-col gap-5">
            <Field label={M.decisionTitle} name="title" errors={form.errors.title}>
              <Input name="title" maxLength={255} defaultValue={item?.Title ?? ""} />
            </Field>

            <div className={FIELD_PAIR}>
              <Field label={M.status} name="status" errors={form.errors.status}>
                <ListSelect
                  list="decision.status"
                  current={item?.Status}
                  name="status"
                  defaultValue={item?.Status ?? ""}
                >
                  <option value="">{M.statusNone}</option>
                </ListSelect>
              </Field>

              <Field label={M.dateLogged} name="dateLogged" errors={form.errors.dateLogged}>
                <Input type="date" name="dateLogged" defaultValue={toDateInput(item?.DateLogged)} />
              </Field>
            </div>

            <Field
              label={M.owner}
              name="ownerStakeholderId"
              errors={form.errors.ownerStakeholderId}
            >
              <StakeholderSelect
                name="ownerStakeholderId"
                options={people}
                defaultValue={item?.OwnerStakeholderId ?? null}
                projectId={projectId}
                canAdd={canAdd}
                onSelect={canEdit ? markDirty : undefined}
              />
            </Field>

            <Field label={M.impactedAreas} name="impactedAreas[]">
              <LabelMultiSelect
                list="decision.impacted-area"
                name="impactedAreas[]"
                defaultValue={item?.ImpactedAreas}
                disabled={!canEdit}
                removeLabel={M.removeChip}
                emptyPlaceholder={M.noAreas}
                onChange={canEdit ? markDirty : undefined}
              />
            </Field>

            <Field label={M.consulted} name="consultedStakeholderIds[]">
              <StakeholderMultiSelect
                projectId={projectId}
                canAdd={canAdd}
                options={people}
                selected={consulted}
                disabled={!canEdit}
                inputName="consultedStakeholderIds[]"
                removeLabel={M.removeChip}
                emptyPlaceholder={M.noStakeholders}
                onAdd={(option) => {
                  setConsulted((prev) => withPick(prev, option));
                  setConsultedDirty(true);
                  markDirty();
                }}
                onRemove={(id) => {
                  setConsulted((prev) => withoutPick(prev, id));
                  setConsultedDirty(true);
                  markDirty();
                }}
              />
            </Field>

            <SharedToolbarScope>
              <SharedEditorToolbar />
              <Field
                label={M.problemContext}
                name="problemContext"
                errors={form.errors.problemContext}
              >
                <RichTextEditor name="problemContext" defaultValue={item?.ProblemContext} />
              </Field>

              <Field
                label={M.optionsConsidered}
                name="optionsConsidered"
                errors={form.errors.optionsConsidered}
              >
                <RichTextEditor name="optionsConsidered" defaultValue={item?.OptionsConsidered} />
              </Field>

              <Field label={M.rationale} name="rationale" errors={form.errors.rationale}>
                <RichTextEditor name="rationale" defaultValue={item?.Rationale} />
              </Field>

              <Field label={M.nextSteps} name="nextSteps" errors={form.errors.nextSteps}>
                <RichTextEditor name="nextSteps" defaultValue={item?.NextSteps} />
              </Field>
            </SharedToolbarScope>

            <Field
              label={M.supersededBy}
              name="supersededByDecisionId"
              errors={form.errors.supersededByDecisionId}
            >
              <Select
                name="supersededByDecisionId"
                defaultValue={
                  item?.SupersededByDecisionId === null
                    ? ""
                    : String(item?.SupersededByDecisionId ?? "")
                }
              >
                <option value="">{M.supersededByNone}</option>
                {decisionOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
            {item ? attachments : null}
          </fieldset>

          <div className="flex flex-wrap items-center gap-2 px-4 py-2">
            {canEdit ? (
              <Button type="submit" pending={pending} data-testid="decision-save">
                {actions.save}
              </Button>
            ) : null}
            <Button type="button" variant="secondary" onClick={requestClose}>
              {actions.cancel}
            </Button>
            {item && canDelete ? (
              <Button
                type="button"
                variant="danger"
                data-testid="decision-delete"
                onClick={() => setConfirmDelete(true)}
              >
                {actions.delete}
              </Button>
            ) : null}
          </div>
        </form>

        {item ? (
          <ConfirmDialog
            open={confirmDelete}
            onOpenChange={setConfirmDelete}
            title={confirmDeleteMessages.title(M.entity, M.ref(item.DecisionNumber))}
            body={confirmDeleteMessages.body}
            confirmLabel={actions.delete}
            onConfirm={() => onDelete(shownRowVer)}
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
