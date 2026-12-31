"use client";

import {
  actions,
  app,
  confirmDelete as confirmDeleteMessages,
  errors,
  feedback,
} from "@/lib/messages/common";
import { risksIssues, visibility } from "@/lib/messages/projects";
import { useSingleSave } from "@/components/ui/form/use-single-save";
import { DeliverableCombobox } from "@/components/ui/form/deliverable-combobox";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { ConflictRecoveryButton } from "@/components/ui/conflict-dialog";
import type { ConflictRecovery } from "@/components/ui/conflict-recovery";
import { useFormRecovery } from "@/components/ui/form/use-form-recovery";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Sheet } from "@/components/ui/dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { FIELD_PAIR } from "@/components/ui/form/field-row";
import { Input, Switch } from "@/components/ui/form/inputs";
import { ListSelect } from "@/components/ui/form/list-select";
import { VisibilitySelect } from "@/components/ui/form/visibility-select";
import { RichTextEditor } from "@/components/ui/rich-text/rich-text-editor";
import { SharedEditorToolbar, SharedToolbarScope } from "@/components/ui/rich-text/shared-toolbar";
import { useUnsavedChangesGuard } from "@/components/ui/form/use-unsaved-changes-guard";
import { useZodForm } from "@/components/ui/form/use-zod-form";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { useToast } from "@/components/ui/toast";
import { toDateInput } from "@/lib/format";
import { sheetUndo } from "@/lib/undo/steps";
import { usePageHistory } from "@/components/undo/page-history";
import { richTextToPlain } from "@/lib/rich-text/plain-text";
import { RISK_ISSUE_CATEGORY, RISK_ISSUE_STATUS, type RiskIssueRow } from "../schemas/risk-issue";
import {
  riskIssueFormSchema,
  updateRiskIssueFormSchema,
  riskIssueFormValues,
} from "../schemas/risk-issue-form";
import { createRiskIssueAction, deleteRiskIssueAction, updateRiskIssueAction } from "../actions";
import { BoardDecisionPanel } from "./board-decision-panel";
import { notifySaved } from "@/lib/cross-window";
import { PersonPicker } from "@/modules/people/components/person-picker";

/** The record's own words, cut to fit a title or a confirmation. */
function label(item: RiskIssueRow | null, max: number): string {
  const text = richTextToPlain(item?.Description) || app.untitled;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/**
 * Risk/issue detail/edit sheet (ADR-0010 default pattern): URL-synced via ?id=
 * (numeric id or "new"); closing clears the param. Project scope travels as a
 * hidden field, and the stored dates travel with it so an update that leaves
 * them untouched keeps passing the date-order rule (date-range.ts).
 */
export function RiskIssueSheet({
  item,
  isNew,
  projectId,
  canEdit,
  canDelete,
  isExternal = false,
  attachments,
  showIssueControl = false,
  deliverables = [],
  decisions = [],
}: {
  item: RiskIssueRow | null;
  isNew: boolean;
  projectId: number;
  canEdit: boolean;
  canDelete: boolean;
  isExternal?: boolean;
  /** The saved record's files, loaded by the page. */
  attachments?: React.ReactNode;
  /** The project runs under PRINCE2, so every record carries the issue-control fields. */
  showIssueControl?: boolean;
  deliverables?: { id: number; label: string }[];
  decisions?: { id: number; label: string }[];
}) {
  const router = useRouter();
  const { update, searchParams } = useListUrlState();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const pageHistory = usePageHistory();
  const undoStep = sheetUndo<RiskIssueRow>({
    moduleKey: "risks-issues",
    idOf: (row) => row.RiskIssueId,
    nameOf: (row) => row.Description,
    before: item,
    toFormValues: riskIssueFormValues,
    update: updateRiskIssueAction,
    create: createRiskIssueAction,
    remove: (row) => deleteRiskIssueAction({ riskIssueId: row.RiskIssueId, rowVer: row.RowVer }),
  });
  const schema = item ? updateRiskIssueFormSchema : riskIssueFormSchema;
  const form = useZodForm(schema);
  const [pending, startTransition] = useSingleSave();
  const [summary, setSummary] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [boardDecisionDirty, setBoardDecisionDirty] = useState(false);
  const [showUnsaved, setShowUnsaved] = useState(false);
  const recordKey = item ? item.RiskIssueId : isNew ? "new" : "closed";
  const serverKey = item ? `${item.RiskIssueId}:${item.RowVer}` : isNew ? "new" : "closed";
  const [shownRecordKey, setShownRecordKey] = useState(recordKey);
  const [shownServerKey, setShownServerKey] = useState(serverKey);
  const [shownRowVer, setShownRowVer] = useState(item?.RowVer ?? 0);
  const [formSeq, setFormSeq] = useState(0);
  const [boardPanelKey, setBoardPanelKey] = useState(0);
  const pendingNavRef = useRef<(() => void) | null>(null);
  const anyDirty = isDirty || boardDecisionDirty;
  const { markClean } = useUnsavedChangesGuard(anyDirty);

  if (shownRecordKey !== recordKey) {
    setShownRecordKey(recordKey);
    setShownServerKey(serverKey);
    setShownRowVer(item?.RowVer ?? 0);
    setIsDirty(false);
    setBoardDecisionDirty(false);
    setShowUnsaved(false);
    setSummary(null);
    setConflict(false);
    form.reset();
    setFormSeq((seq) => seq + 1);
    setBoardPanelKey((seq) => seq + 1);
  } else if (shownServerKey !== serverKey && !anyDirty) {
    setShownServerKey(serverKey);
    setShownRowVer(item?.RowVer ?? 0);
    setShowUnsaved(false);
    setSummary(null);
    setConflict(false);
    form.reset();
    setFormSeq((seq) => seq + 1);
  }

  useEffect(() => {
    function handleBeforeNavigate(e: Event) {
      if (!anyDirty) return;
      e.preventDefault();
      const detail =
        e instanceof CustomEvent ? (e.detail as { resume?: unknown } | undefined) : undefined;
      pendingNavRef.current =
        typeof detail?.resume === "function" ? (detail.resume as () => void) : null;
      setShowUnsaved(true);
    }
    window.addEventListener("before-navigate", handleBeforeNavigate);
    return () => window.removeEventListener("before-navigate", handleBeforeNavigate);
  }, [anyDirty]);

  const close = () => {
    // Clear the guard ref SYNCHRONOUSLY before update() so the history.replaceState
    // intercept in useUnsavedChangesGuard does not re-open the discard dialog.
    markClean();
    setIsDirty(false);
    setBoardDecisionDirty(false);
    setShowUnsaved(false);
    update({ id: null, page: searchParams.get("page") ?? null });
  };

  const reloadAfterConflict = () => {
    markClean();
    setIsDirty(false);
    setBoardDecisionDirty(false);
    setShowUnsaved(false);
    setConflict(false);
    setSummary(null);
    form.reset();
    setShownServerKey(serverKey);
    setShownRowVer(item?.RowVer ?? 0);
    setFormSeq((seq) => seq + 1);
    setBoardPanelKey((seq) => seq + 1);
    router.refresh();
  };

  const { track, recovery: baseRecovery } = useFormRecovery({
    name: item ? label(item, 60) : risksIssues.newItem,
    identity: ["riskIssueId", "rowVer", "dateIdentifiedWas", "dueDateWas"],
    create: createRiskIssueAction,
    onCreated: () => {
      markClean();
      setIsDirty(false);
      setBoardDecisionDirty(false);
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
    if (anyDirty) setShowUnsaved(true);
    else close();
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
        const result = item ? await updateRiskIssueAction(data) : await createRiskIssueAction(data);
        if (result.ok) {
          const step = undoStep(result.data, data, pageHistory.book);
          if (step) pageHistory.record(step);
          toast({
            variant: "success",
            title: item ? feedback.saved : feedback.created,
          });
          announce(item ? feedback.saved : feedback.created);
          close();
          router.refresh();
          notifySaved();
        } else {
          form.applyResult(result);
          setSummary(result.error.message);
          if (result.error.code === "CONFLICT") {
            setConflict(true);
            announce(result.error.message);
          }
        }
      } catch {
        setSummary(errors.INTERNAL);
      }
    });
  };

  const onDelete = () => {
    if (!item) return;
    startTransition(async () => {
      try {
        const result = await deleteRiskIssueAction({
          riskIssueId: item.RiskIssueId,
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

  // The issue-control fields belong to a PRINCE2 project, and to any record already filed as an
  // issue, so a Standard project that raised one can still complete it.
  const issueControl = showIssueControl || item?.Category === RISK_ISSUE_CATEGORY.issue;
  const open = isNew || item !== null;

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!next) requestClose();
        }}
        title={item ? label(item, 60) : risksIssues.newItem}
      >
        <form
          key={`record:${recordKey}:${formSeq}`}
          ref={track}
          noValidate
          onBlur={canEdit ? form.onBlur : undefined}
          onSubmit={onSubmit}
          data-testid="risk-issue-form"
          className="flex flex-col gap-5"
        >
          <ErrorSummary message={summary} />
          <ConflictRecoveryButton conflict={conflict} recovery={recovery} />

          {/* Hidden fields */}
          <input type="hidden" name="projectId" value={item?.ProjectId ?? projectId} />
          {item ? (
            <>
              <input type="hidden" name="riskIssueId" value={item.RiskIssueId} />
              <input type="hidden" name="rowVer" value={shownRowVer} />
              {/* The stored dates, so an untouched pair keeps passing the order rule. */}
              <input
                type="hidden"
                name="dateIdentifiedWas"
                value={toDateInput(item.DateIdentified)}
              />
              <input type="hidden" name="dueDateWas" value={toDateInput(item.DueDate)} />
            </>
          ) : null}

          <SharedToolbarScope>
            <fieldset
              disabled={!canEdit}
              className="flex flex-col gap-5"
              onChange={() => setIsDirty(true)}
            >
              <SharedEditorToolbar />
              <Field
                label={risksIssues.description}
                name="description"
                errors={form.errors.description}
              >
                <RichTextEditor name="description" defaultValue={item?.Description} />
              </Field>

              <div className={FIELD_PAIR}>
                <Field label={risksIssues.category} name="category" errors={form.errors.category}>
                  <ListSelect
                    list="risk-issue.category"
                    current={item?.Category}
                    name="category"
                    defaultValue={item ? (item.Category ?? "") : RISK_ISSUE_CATEGORY.risk}
                  >
                    <option value="">{risksIssues.categoryNone}</option>
                  </ListSelect>
                </Field>

                <Field label={risksIssues.status} name="status" errors={form.errors.status}>
                  <ListSelect
                    list="risk-issue.status"
                    current={item?.Status}
                    name="status"
                    defaultValue={item ? (item.Status ?? "") : RISK_ISSUE_STATUS.open}
                  >
                    <option value="">{risksIssues.statusNone}</option>
                  </ListSelect>
                </Field>
              </div>

              <div className={FIELD_PAIR}>
                <Field label={risksIssues.priority} name="priority" errors={form.errors.priority}>
                  <ListSelect
                    list="risk-issue.priority"
                    current={item?.Priority}
                    name="priority"
                    defaultValue={item?.Priority ?? ""}
                  >
                    <option value="">{risksIssues.priorityNone}</option>
                  </ListSelect>
                </Field>

                <Field label={risksIssues.impact} name="impact" errors={form.errors.impact}>
                  <ListSelect
                    list="risk-issue.impact"
                    current={item?.Impact}
                    name="impact"
                    defaultValue={item?.Impact ?? ""}
                  >
                    <option value="">{risksIssues.impactNone}</option>
                  </ListSelect>
                </Field>
              </div>

              <div className={FIELD_PAIR}>
                <Field
                  label={risksIssues.probability}
                  name="probability"
                  errors={form.errors.probability}
                >
                  <ListSelect
                    list="risk-issue.probability"
                    current={item?.Probability}
                    name="probability"
                    defaultValue={item?.Probability ?? ""}
                  >
                    <option value="">{risksIssues.probabilityNone}</option>
                  </ListSelect>
                </Field>

                <Field label={risksIssues.owner} name="owner" errors={form.errors.owner}>
                  <PersonPicker
                    personIdName="ownerPersonId"
                    textName="owner"
                    defaultPersonId={item?.OwnerPersonId}
                    defaultPersonName={item?.OwnerPersonName}
                    defaultText={item?.Owner}
                    onSelect={canEdit ? () => setIsDirty(true) : undefined}
                  />
                </Field>
              </div>

              <div className={FIELD_PAIR}>
                <Field
                  label={risksIssues.dateIdentified}
                  name="dateIdentified"
                  errors={form.errors.dateIdentified}
                >
                  <Input
                    type="date"
                    name="dateIdentified"
                    defaultValue={toDateInput(item?.DateIdentified)}
                  />
                </Field>

                <Field label={risksIssues.dueDate} name="dueDate" errors={form.errors.dueDate}>
                  <Input type="date" name="dueDate" defaultValue={toDateInput(item?.DueDate)} />
                </Field>
              </div>

              <Field
                label={visibility.label}
                name="visibilityScope"
                errors={form.errors.visibilityScope}
              >
                <VisibilitySelect
                  name="visibilityScope"
                  defaultValue={item?.VisibilityScope ?? "Shared"}
                  isExternal={isExternal}
                  testId="risk-issue-visibility"
                />
              </Field>

              <Field
                label={risksIssues.mitigationPlan}
                name="mitigationPlan"
                errors={form.errors.mitigationPlan}
              >
                <RichTextEditor name="mitigationPlan" defaultValue={item?.MitigationPlan} />
              </Field>
              {issueControl ? (
                <>
                  <div className={FIELD_PAIR}>
                    <Field
                      label={risksIssues.issueType}
                      name="issueType"
                      errors={form.errors.issueType}
                    >
                      <ListSelect
                        list="risk-issue.issue-type"
                        current={item?.IssueType}
                        name="issueType"
                        defaultValue={item?.IssueType ?? ""}
                      >
                        <option value="">{risksIssues.issueTypeNone}</option>
                      </ListSelect>
                    </Field>

                    <Field
                      label={risksIssues.severity}
                      name="severity"
                      errors={form.errors.severity}
                    >
                      <ListSelect
                        list="risk-issue.severity"
                        current={item?.Severity}
                        name="severity"
                        defaultValue={item?.Severity ?? ""}
                      >
                        <option value="">{risksIssues.severityNone}</option>
                      </ListSelect>
                    </Field>
                  </div>

                  <div className={FIELD_PAIR}>
                    <Field
                      label={risksIssues.raisedBy}
                      name="raisedBy"
                      errors={form.errors.raisedBy}
                    >
                      <PersonPicker
                        personIdName="raisedByPersonId"
                        textName="raisedBy"
                        defaultPersonId={item?.RaisedByPersonId}
                        defaultPersonName={item?.RaisedBy}
                        defaultText={item?.RaisedBy}
                        keepName
                        onSelect={canEdit ? () => setIsDirty(true) : undefined}
                      />
                    </Field>

                    <Field
                      label={risksIssues.reportAuthor}
                      name="reportAuthor"
                      errors={form.errors.reportAuthor}
                    >
                      <PersonPicker
                        personIdName="reportAuthorPersonId"
                        textName="reportAuthor"
                        defaultPersonId={item?.ReportAuthorPersonId}
                        defaultPersonName={item?.ReportAuthor}
                        defaultText={item?.ReportAuthor}
                        keepName
                        onSelect={canEdit ? () => setIsDirty(true) : undefined}
                      />
                    </Field>
                  </div>

                  <Field
                    label={risksIssues.affectedDeliverable}
                    name="affectedDeliverableId"
                    errors={form.errors.affectedDeliverableId}
                  >
                    <DeliverableCombobox
                      projectId={projectId}
                      name="affectedDeliverableId"
                      defaultValue={
                        item?.AffectedDeliverableId ? String(item.AffectedDeliverableId) : ""
                      }
                      emptyLabel={risksIssues.affectedDeliverableNone}
                      options={deliverables.map((d) => ({ value: String(d.id), label: d.label }))}
                    />
                  </Field>

                  <Field
                    label={risksIssues.impactAnalysis}
                    name="impactAnalysis"
                    errors={form.errors.impactAnalysis}
                  >
                    <RichTextEditor name="impactAnalysis" defaultValue={item?.ImpactAnalysis} />
                  </Field>

                  <Field
                    label={risksIssues.recommendation}
                    name="recommendation"
                    errors={form.errors.recommendation}
                  >
                    <RichTextEditor name="recommendation" defaultValue={item?.Recommendation} />
                  </Field>

                  <Field
                    label={risksIssues.closureDate}
                    name="closureDate"
                    errors={form.errors.closureDate}
                  >
                    <Input
                      type="date"
                      name="closureDate"
                      defaultValue={toDateInput(item?.ClosureDate)}
                    />
                  </Field>

                  <Switch
                    name="formalReportRequired"
                    label={risksIssues.formalReportRequired}
                    defaultChecked={item?.FormalReportRequired ?? false}
                  />
                </>
              ) : null}

              {item ? attachments : null}
            </fieldset>
          </SharedToolbarScope>

          <div className="flex flex-wrap items-center gap-2 py-2">
            {canEdit ? (
              <Button type="submit" pending={pending} data-testid="risk-issue-save">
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
                data-testid="risk-issue-delete"
                onClick={() => setConfirmDelete(true)}
              >
                {actions.delete}
              </Button>
            ) : null}
          </div>
        </form>

        {item && issueControl ? (
          <BoardDecisionPanel
            key={`board-decision:${item.RiskIssueId}:${boardPanelKey}`}
            item={item}
            decisions={decisions}
            canEdit={canEdit}
            onDirtyChange={setBoardDecisionDirty}
          />
        ) : null}

        {item ? (
          <ConfirmDialog
            open={confirmDelete}
            onOpenChange={setConfirmDelete}
            title={confirmDeleteMessages.title(risksIssues.entity, label(item, 40))}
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
