"use client";

import { actions, conflictRecovery, feedback } from "@/lib/messages/common";
import { requirements } from "@/lib/messages/wbs";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { Button } from "@/components/ui/button";
import { ConflictRecoveryButton } from "@/components/ui/conflict-dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { type MultiSelectOption } from "@/components/ui/form/multi-select";
import { useSheetFormActions } from "@/components/ui/form/use-sheet-form-actions";
import { useZodForm } from "@/components/ui/form/use-zod-form";
import { sheetUndo } from "@/lib/undo/steps";
import {
  createRequirementAction,
  deleteRequirementAction,
  updateRequirementAction,
} from "../actions";
import { titleMatches } from "../canvas/title-match";
import type { CanvasItem } from "../schemas/canvas";
import { allowedUpstreamTypes, typesKeepingLinks, type LinkRule } from "../schemas/link-rules";
import type { RequirementOption, RequirementRow } from "../schemas/requirement";
import {
  createRequirementFormSchema,
  requirementFormValues,
  updateRequirementFormSchema,
} from "../schemas/requirement-form";
import { type RequirementType } from "../schemas/requirement-types";
import { deleteBlockedReason, deleteConsequence, pickedOptions } from "./register-model";
import { type DeleteChoice, RequirementDeleteDialog } from "./requirement-delete-dialog";
import { RequirementFormFields } from "./requirement-form-fields";

const M = requirements;

type Picked = Dispatch<SetStateAction<MultiSelectOption[]>>;

/** A requirement as the link picker shows it: "BR-1.2 The service runs at night". */
export function linkChoice(option: RequirementOption): MultiSelectOption {
  return { id: option.id, label: `${option.ref} ${option.text}` };
}

const addTo = (set: Picked) => (option: MultiSelectOption) =>
  set((prev) => (prev.some((p) => p.id === option.id) ? prev : [...prev, option]));

const removeFrom = (set: Picked) => (id: number) => set((prev) => prev.filter((p) => p.id !== id));

/**
 * One requirement's form inside the register's sheet. The type decides the rest: a solution
 * validates needs, carries a met tick and goes to deliverables; a test case validates solutions and
 * its tick says it passed; a need only shows what validates it. Both id lists are sent with their
 * "set" flag, so saving here replaces them; a datasheet cell edit never sends them and leaves them
 * alone. The offered types are the ones the picked links and allocations fit (usp_Requirement_Update
 * refuses the others with a message the action wrapper hides).
 */
export function RequirementForm({
  requirement,
  projectId,
  initialType,
  initialValidates,
  initialParent,
  linkOptions,
  linkRules,
  deliverableOptions,
  canEdit,
  canDelete,
  onDone,
  closeRequestRef,
  matchAgainst,
}: {
  requirement: RequirementRow | null;
  projectId: number;
  /** A new requirement's starting type: the merge link's, else the filtered type. */
  initialType: RequirementType;
  /** A new requirement's starting links: the merge link's selected rows. */
  initialValidates: readonly number[];
  /** The requirement a new one goes under, from ?parent=; null for a root. */
  initialParent: RequirementRow | null;
  /** Every need and solution in the project; the picker offers the side above this type. */
  linkOptions: RequirementOption[];
  linkRules: readonly LinkRule[];
  deliverableOptions: MultiSelectOption[];
  canEdit: boolean;
  canDelete: boolean;
  onDone: () => void;
  closeRequestRef?: { current: (() => void) | null };
  /** A new requirement whose text matches one of these warns once before it saves. */
  matchAgainst?: readonly Pick<CanvasItem, "Ref" | "Title">[];
}) {
  const schema = requirement ? updateRequirementFormSchema : createRequirementFormSchema;
  const form = useZodForm(schema);

  const allChoices = useMemo(() => linkOptions.map(linkChoice), [linkOptions]);
  const initialTypeValue = requirement?.RequirementType ?? initialType;
  const initialValidatesList = useMemo(
    () => pickedOptions(initialValidates, allChoices),
    [initialValidates, allChoices],
  );
  const initialDeliverablesList = useMemo(
    () => pickedOptions(requirement?.DeliverableIds ?? [], deliverableOptions),
    [requirement, deliverableOptions],
  );

  const [type, setType] = useState<RequirementType>(initialTypeValue);
  const linkChoices = useMemo(() => {
    const wanted = new Set<RequirementType>(allowedUpstreamTypes(linkRules, type));
    return linkOptions.filter((o) => wanted.has(o.type)).map(linkChoice);
  }, [linkOptions, linkRules, type]);
  const [validates, setValidates] = useState<MultiSelectOption[]>(initialValidatesList);
  const [deliverables, setDeliverables] = useState<MultiSelectOption[]>(initialDeliverablesList);
  const [selectionDirty, setSelectionDirty] = useState(false);
  const [warned, setWarned] = useState<{ text: string; refs: string } | null>(null);

  // What the save will leave behind, so the select offers exactly the types the procs accept.
  const pickedIds = new Set(validates.map((option) => option.id));
  const offeredTypes = typesKeepingLinks(linkRules, {
    type: requirement?.RequirementType ?? type,
    upstream: requirement
      ? requirement.Validates.map((r) => r.type)
      : linkOptions.filter((o) => pickedIds.has(o.id)).map((o) => o.type),
    downstream: requirement?.ValidatedBy.map((r) => r.type) ?? [],
    onWbs: deliverables.length > 0,
  });

  const recordKey = requirement?.RequirementId ?? "new";
  const serverKey = requirement ? `${requirement.RequirementId}:${requirement.RowVer}` : "new";
  const resetLocal = useCallback(() => {
    setType(initialTypeValue);
    setValidates(initialValidatesList);
    setDeliverables(initialDeliverablesList);
    setSelectionDirty(false);
    setWarned(null);
  }, [initialTypeValue, initialValidatesList, initialDeliverablesList]);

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
    isEdit: requirement !== null,
    onSuccess: onDone,
    form,
    dirty: selectionDirty,
    onClean: resetLocal,
    recordKey,
    serverKey,
    rowVer: requirement?.RowVer ?? 0,
    createAction: createRequirementAction,
    copy: {
      name: requirement?.Ref ?? conflictRecovery.record,
      identity: ["requirementId", "rowVer"],
    },
    updateAction: updateRequirementAction,
    deleteAction: ({ rowVer, ...choice }: DeleteChoice & { rowVer: number }) =>
      requirement
        ? deleteRequirementAction({
            requirementId: requirement.RequirementId,
            rowVer,
            ...choice,
          })
        : Promise.resolve({
            ok: false as const,
            error: { code: "NOT_FOUND" as const, message: "" },
          }),
    undo: sheetUndo<RequirementRow>({
      moduleKey: "requirements",
      idOf: (row) => row.RequirementId,
      nameOf: (row) => `${row.Ref} ${row.Requirement}`,
      before: requirement,
      toFormValues: requirementFormValues,
      update: updateRequirementAction,
      create: createRequirementAction,
      remove: (row) =>
        deleteRequirementAction({ requirementId: row.RequirementId, rowVer: row.RowVer }),
    }),
  });

  useEffect(() => {
    if (!closeRequestRef) return;
    closeRequestRef.current = requestClose;
    return () => {
      closeRequestRef.current = null;
    };
  }, [closeRequestRef, requestClose]);

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    const text = String(new FormData(e.currentTarget).get("requirement") ?? "");
    const refs = requirement ? [] : titleMatches(text, matchAgainst ?? []).map((item) => item.Ref);
    if (refs.length === 0) setWarned(null);
    else if (warned?.text !== text) {
      e.preventDefault();
      setWarned({ text, refs: refs.join(", ") });
      return;
    }
    onSubmit(e);
  };

  // The update ignores it; "Save as new copy" needs it to keep a sub-requirement under its parent.
  const parentId = initialParent?.RequirementId ?? requirement?.ParentRequirementId ?? null;
  const deleteBlocked = requirement ? deleteBlockedReason(requirement) : null;

  return (
    <form
      key={formKey}
      noValidate
      onChange={canEdit ? markDirty : undefined}
      onBlur={canEdit ? form.onBlur : undefined}
      onSubmit={submit}
      data-testid="requirement-form"
      className="flex flex-col gap-5"
    >
      <ErrorSummary message={summary} />
      <ConflictRecoveryButton conflict={conflict} recovery={recovery} />
      <input type="hidden" name="projectId" value={requirement?.ProjectId ?? projectId} />
      {parentId !== null ? (
        <input type="hidden" name="parentRequirementId" value={parentId} />
      ) : null}
      {requirement ? null : <input type="hidden" name="validatesSet" value="1" />}
      {requirement ? (
        <>
          <input type="hidden" name="requirementId" value={requirement.RequirementId} />
          <input type="hidden" name="rowVer" value={shownRowVer} />
        </>
      ) : null}

      <RequirementFormFields
        requirement={requirement}
        projectId={projectId}
        initialParent={initialParent}
        type={type}
        offeredTypes={offeredTypes}
        linkChoices={linkChoices}
        linkRules={linkRules}
        validates={validates}
        deliverables={deliverables}
        deliverableOptions={deliverableOptions}
        canEdit={canEdit}
        errors={form.errors}
        onTypeChange={(next) => {
          setType(next);
          setSelectionDirty(true);
          markDirty();
        }}
        onAddValidates={(option) => {
          addTo(setValidates)(option);
          setSelectionDirty(true);
          markDirty();
        }}
        onRemoveValidates={(id) => {
          removeFrom(setValidates)(id);
          setSelectionDirty(true);
          markDirty();
        }}
        onAddDeliverable={(option) => {
          addTo(setDeliverables)(option);
          setSelectionDirty(true);
          markDirty();
        }}
        onRemoveDeliverable={(id) => {
          removeFrom(setDeliverables)(id);
          setSelectionDirty(true);
          markDirty();
        }}
      />

      {warned ? (
        <p
          role="alert"
          data-testid="requirement-title-warning"
          className="rounded-md border border-warning bg-warning-soft px-3 py-2 text-sm text-ink"
        >
          {M.canvas.titleMatches(warned.refs)}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 px-4 py-2">
        {canEdit ? (
          <Button type="submit" pending={pending} data-testid="requirement-save">
            {actions.save}
          </Button>
        ) : null}
        <Button type="button" variant="secondary" onClick={requestClose}>
          {actions.cancel}
        </Button>
        {requirement && canDelete && deleteBlocked === null ? (
          <Button
            type="button"
            variant="danger"
            data-testid="requirement-delete"
            onClick={() => setConfirmDelete(true)}
          >
            {actions.delete}
          </Button>
        ) : null}
        {requirement && canDelete && deleteBlocked !== null ? (
          <>
            <p className="text-sm text-ink-muted" data-testid="requirement-delete-blocked">
              {deleteBlocked}
            </p>
            <Button
              type="button"
              variant="danger"
              data-testid="requirement-parent-delete"
              onClick={() => setConfirmDelete(true)}
            >
              {M.deleteParent}
            </Button>
          </>
        ) : null}
      </div>

      {requirement && deleteBlocked === null ? (
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title={M.deleteTitle(requirement.Ref)}
          body={deleteConsequence(requirement)}
          confirmLabel={actions.delete}
          onConfirm={() => onDelete({ childAction: "None", rowVer: shownRowVer })}
          pending={pending}
        />
      ) : null}
      {requirement && deleteBlocked !== null && confirmDelete ? (
        <RequirementDeleteDialog
          requirement={requirement}
          onOpenChange={setConfirmDelete}
          onConfirm={(choice) => onDelete({ ...choice, rowVer: shownRowVer })}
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
