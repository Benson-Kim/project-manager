"use client";

import { DeliverableCombobox } from "@/modules/key-deliverables/components/deliverable-combobox";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { ConflictRecoveryButton } from "@/components/ui/conflict-dialog";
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
import { messages } from "@/lib/messages";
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
  const text = richTextToPlain(item?.Description) || messages.app.untitled;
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
  const [pending, startTransition] = useTransition();
  const [summary, setSummary] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const { track, recovery } = useFormRecovery({
    name: item ? label(item, 60) : messages.risksIssues.newItem,
    identity: ["riskIssueId", "rowVer", "dateIdentifiedWas", "dueDateWas"],
    create: createRiskIssueAction,
    onCreated: () => {
      setConflict(false);
      setSummary(null);
      close();
    },
  });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [boardDecisionDirty, setBoardDecisionDirty] = useState(false);
  const [showUnsaved, setShowUnsaved] = useState(false);
  const pendingNavRef = useRef<(() => void) | null>(null);
  const anyDirty = isDirty || boardDecisionDirty;
  const { markClean } = useUnsavedChangesGuard(anyDirty);

  useEffect(() => {
    function handleBeforeNavigate(e: Event) {
      if (!anyDirty) return;
      e.preventDefault();
      const resume = (e as CustomEvent<{ resume: () => void }>).detail.resume;
      pendingNavRef.current = resume;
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
    if (!form.validate(formEl)) {
      setSummary(messages.errors.summaryTitle);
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
            title: item ? messages.feedback.saved : messages.feedback.created,
          });
          announce(item ? messages.feedback.saved : messages.feedback.created);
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
        setSummary(messages.errors.INTERNAL);
      }
    });
  };

  const onDelete = () => {
    if (!item) return;
    startTransition(async () => {
      try {
        const result = await deleteRiskIssueAction({
          riskIssueId: item.RiskIssueId,
          rowVer: item.RowVer,
        });
        setConfirmDelete(false);
        if (result.ok) {
          toast({ variant: "success", title: messages.feedback.deleted });
          announce(messages.feedback.deleted);
          close();
          router.refresh();
          notifySaved();
        } else {
          setSummary(result.error.message);
          if (result.error.code === "CONFLICT") setConflict(true);
        }
      } catch {
        setConfirmDelete(false);
        setSummary(messages.errors.INTERNAL);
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
        title={item ? label(item, 60) : messages.risksIssues.newItem}
      >
        <form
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
              <input type="hidden" name="rowVer" value={item.RowVer} />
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
                label={messages.risksIssues.description}
                name="description"
                errors={form.errors.description}
              >
                <RichTextEditor name="description" defaultValue={item?.Description} />
              </Field>

              <div className={FIELD_PAIR}>
                <Field
                  label={messages.risksIssues.category}
                  name="category"
                  errors={form.errors.category}
                >
                  <ListSelect
                    list="risk-issue.category"
                    current={item?.Category}
                    name="category"
                    defaultValue={item ? (item.Category ?? "") : RISK_ISSUE_CATEGORY.risk}
                  >
                    <option value="">{messages.risksIssues.categoryNone}</option>
                  </ListSelect>
                </Field>

                <Field
                  label={messages.risksIssues.status}
                  name="status"
                  errors={form.errors.status}
                >
                  <ListSelect
                    list="risk-issue.status"
                    current={item?.Status}
                    name="status"
                    defaultValue={item ? (item.Status ?? "") : RISK_ISSUE_STATUS.open}
                  >
                    <option value="">{messages.risksIssues.statusNone}</option>
                  </ListSelect>
                </Field>
              </div>

              <div className={FIELD_PAIR}>
                <Field
                  label={messages.risksIssues.priority}
                  name="priority"
                  errors={form.errors.priority}
                >
                  <ListSelect
                    list="risk-issue.priority"
                    current={item?.Priority}
                    name="priority"
                    defaultValue={item?.Priority ?? ""}
                  >
                    <option value="">{messages.risksIssues.priorityNone}</option>
                  </ListSelect>
                </Field>

                <Field
                  label={messages.risksIssues.impact}
                  name="impact"
                  errors={form.errors.impact}
                >
                  <ListSelect
                    list="risk-issue.impact"
                    current={item?.Impact}
                    name="impact"
                    defaultValue={item?.Impact ?? ""}
                  >
                    <option value="">{messages.risksIssues.impactNone}</option>
                  </ListSelect>
                </Field>
              </div>

              <div className={FIELD_PAIR}>
                <Field
                  label={messages.risksIssues.probability}
                  name="probability"
                  errors={form.errors.probability}
                >
                  <ListSelect
                    list="risk-issue.probability"
                    current={item?.Probability}
                    name="probability"
                    defaultValue={item?.Probability ?? ""}
                  >
                    <option value="">{messages.risksIssues.probabilityNone}</option>
                  </ListSelect>
                </Field>

                <Field label={messages.risksIssues.owner} name="owner" errors={form.errors.owner}>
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
                  label={messages.risksIssues.dateIdentified}
                  name="dateIdentified"
                  errors={form.errors.dateIdentified}
                >
                  <Input
                    type="date"
                    name="dateIdentified"
                    defaultValue={toDateInput(item?.DateIdentified)}
                  />
                </Field>

                <Field
                  label={messages.risksIssues.dueDate}
                  name="dueDate"
                  errors={form.errors.dueDate}
                >
                  <Input type="date" name="dueDate" defaultValue={toDateInput(item?.DueDate)} />
                </Field>
              </div>

              <Field
                label={messages.visibility.label}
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
                label={messages.risksIssues.mitigationPlan}
                name="mitigationPlan"
                errors={form.errors.mitigationPlan}
              >
                <RichTextEditor name="mitigationPlan" defaultValue={item?.MitigationPlan} />
              </Field>
              {issueControl ? (
                <>
                  <div className={FIELD_PAIR}>
                    <Field
                      label={messages.risksIssues.issueType}
                      name="issueType"
                      errors={form.errors.issueType}
                    >
                      <ListSelect
                        list="risk-issue.issue-type"
                        current={item?.IssueType}
                        name="issueType"
                        defaultValue={item?.IssueType ?? ""}
                      >
                        <option value="">{messages.risksIssues.issueTypeNone}</option>
                      </ListSelect>
                    </Field>

                    <Field
                      label={messages.risksIssues.severity}
                      name="severity"
                      errors={form.errors.severity}
                    >
                      <ListSelect
                        list="risk-issue.severity"
                        current={item?.Severity}
                        name="severity"
                        defaultValue={item?.Severity ?? ""}
                      >
                        <option value="">{messages.risksIssues.severityNone}</option>
                      </ListSelect>
                    </Field>
                  </div>

                  <div className={FIELD_PAIR}>
                    <Field
                      label={messages.risksIssues.raisedBy}
                      name="raisedBy"
                      errors={form.errors.raisedBy}
                    >
                      <Input name="raisedBy" maxLength={255} defaultValue={item?.RaisedBy ?? ""} />
                    </Field>

                    <Field
                      label={messages.risksIssues.reportAuthor}
                      name="reportAuthor"
                      errors={form.errors.reportAuthor}
                    >
                      <Input
                        name="reportAuthor"
                        maxLength={255}
                        defaultValue={item?.ReportAuthor ?? ""}
                      />
                    </Field>
                  </div>

                  <Field
                    label={messages.risksIssues.affectedDeliverable}
                    name="affectedDeliverableId"
                    errors={form.errors.affectedDeliverableId}
                  >
                    <DeliverableCombobox
                      projectId={projectId}
                      name="affectedDeliverableId"
                      defaultValue={
                        item?.AffectedDeliverableId ? String(item.AffectedDeliverableId) : ""
                      }
                      emptyLabel={messages.risksIssues.affectedDeliverableNone}
                      options={deliverables.map((d) => ({ value: String(d.id), label: d.label }))}
                    />
                  </Field>

                  <Field
                    label={messages.risksIssues.impactAnalysis}
                    name="impactAnalysis"
                    errors={form.errors.impactAnalysis}
                  >
                    <RichTextEditor name="impactAnalysis" defaultValue={item?.ImpactAnalysis} />
                  </Field>

                  <Field
                    label={messages.risksIssues.recommendation}
                    name="recommendation"
                    errors={form.errors.recommendation}
                  >
                    <RichTextEditor name="recommendation" defaultValue={item?.Recommendation} />
                  </Field>

                  <Field
                    label={messages.risksIssues.closureDate}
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
                    label={messages.risksIssues.formalReportRequired}
                    defaultChecked={item?.FormalReportRequired ?? false}
                  />
                </>
              ) : null}

              {item ? attachments : null}
            </fieldset>
          </SharedToolbarScope>

          <div className="flex flex-wrap items-center gap-2 px-4 py-2">
            {canEdit ? (
              <Button type="submit" pending={pending} data-testid="risk-issue-save">
                {messages.actions.save}
              </Button>
            ) : null}
            <Button type="button" variant="secondary" onClick={requestClose}>
              {messages.actions.cancel}
            </Button>
            {item && canDelete ? (
              <Button
                type="button"
                variant="danger"
                data-testid="risk-issue-delete"
                onClick={() => setConfirmDelete(true)}
              >
                {messages.actions.delete}
              </Button>
            ) : null}
          </div>
        </form>

        {item && issueControl ? (
          <BoardDecisionPanel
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
            title={messages.confirmDelete.title(messages.risksIssues.entity, label(item, 40))}
            body={messages.confirmDelete.body}
            confirmLabel={messages.actions.delete}
            onConfirm={onDelete}
            pending={pending}
          />
        ) : null}
      </Sheet>

      <ConfirmDialog
        open={showUnsaved}
        onOpenChange={setShowUnsaved}
        title={messages.feedback.unsavedChangesTitle}
        body={messages.feedback.unsavedChangesBody}
        confirmLabel={messages.feedback.discard}
        onConfirm={discardAndNavigate}
        pending={false}
      />
    </>
  );
}
