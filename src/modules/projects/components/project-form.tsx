"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { StoredDates } from "@/components/ui/form/stored-dates";
import { DatePicker, Input, Select, Switch, Textarea } from "@/components/ui/form/inputs";
import { LabelMultiSelect } from "@/components/ui/form/label-multi-select";
import { ListSelect } from "@/components/ui/form/list-select";
import { useUnsavedChangesGuard } from "@/components/ui/form/use-unsaved-changes-guard";
import { useZodForm } from "@/components/ui/form/use-zod-form";
import { useToast } from "@/components/ui/toast";
import { messages } from "@/lib/messages";
import { toDateInput } from "@/lib/format";
import { Panel } from "@/components/ui/panel";
import { createProjectAction, deleteProjectAction, updateProjectAction } from "../actions";
import type { ProjectRow } from "../schemas/project";
import { projectFormSchema, updateProjectFormSchema } from "../schemas/project-form";
import { PROGRESS_ROLLUP_MODES } from "@/modules/key-deliverables/schemas/wbs";
import { WORKING_DAYS_MODES } from "@/modules/key-deliverables/schemas/work-calendar";
import { SharedEditorToolbar, SharedToolbarScope } from "@/components/ui/rich-text/shared-toolbar";
import { RichTextEditor } from "@/components/ui/rich-text/rich-text-editor";
import { notifySaved } from "@/lib/cross-window";
import { PersonPicker } from "@/modules/people/components/person-picker";

/**
 * The charter workspace form (ADR-0010 full-route exception):
 * sections Charter, Schedule/phase/progress, Details, Financing grouped with plain headings, ONE
 * submit; blur + submit validation against the same zod schema as the server;
 * CONFLICT surfaces an error summary with a reload affordance; unsaved
 * changes guard the navigation away.
 */
export function ProjectForm({
  project,
  canEdit,
  canDelete,
  milestones,
}: {
  project?: ProjectRow;
  canEdit: boolean;
  canDelete: boolean;
  /** Shown after the scope: read-only, from the work breakdown. */
  milestones?: React.ReactNode;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const schema = project ? updateProjectFormSchema : projectFormSchema;
  // A folded section hides what it holds, so one that already has something written starts open:
  // the client asked for sections that expand to write more, not for filled-in prose to disappear.
  const hasBusinessCase = Boolean(
    project?.DoNothing ||
    project?.AlternativeSolutions ||
    project?.ExpectedBenefits ||
    project?.SuccessMetrics ||
    project?.EstimatedRoi ||
    project?.ObjectiveAlignment?.length,
  );
  const hasScope = Boolean(project?.ProjectScope || project?.KeyDependencies);
  const form = useZodForm(schema);
  const [pending, startTransition] = useTransition();
  const [summary, setSummary] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  // Unsaved changes guard the way out (ADR-0009, ADR-0018 Q1): sidebar and
  // section-nav links, the back button, tab close.
  const [isDirty, setIsDirty] = useState(false);
  const [showUnsaved, setShowUnsaved] = useState(false);
  const [shownRowVer, setShownRowVer] = useState(project?.RowVer ?? 0);
  const [formSeq, setFormSeq] = useState(0);
  const pendingNavRef = useRef<(() => void) | null>(null);
  const { markClean } = useUnsavedChangesGuard(isDirty);
  const clean = () => {
    markClean();
    setIsDirty(false);
  };
  const serverKey = `${project?.ProjectId ?? "new"}:${project?.RowVer ?? 0}`;
  const [fromServerKey, setFromServerKey] = useState(serverKey);
  if (fromServerKey !== serverKey) {
    const switched = project?.ProjectId !== Number(fromServerKey.split(":")[0]);
    setFromServerKey(serverKey);
    if (switched || !isDirty) {
      setShownRowVer(project?.RowVer ?? 0);
      setConflict(false);
      setSummary(null);
      form.reset();
      setFormSeq((seq) => seq + 1);
      if (switched) clean();
    }
  }
  const reload = () => {
    clean();
    setConflict(false);
    setSummary(null);
    form.reset();
    setShownRowVer(project?.RowVer ?? 0);
    setFormSeq((seq) => seq + 1);
    router.refresh();
  };

  useEffect(() => {
    function handleBeforeNavigate(e: Event) {
      if (!isDirty) return;
      e.preventDefault();
      const detail = (e as CustomEvent<{ resume?: unknown }>).detail;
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
    setShowUnsaved(false);
    clean();
    resume?.();
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    if (!form.validate(formElement)) {
      setSummary(messages.errors.VALIDATION);
      return;
    }
    setSummary(null);
    setConflict(false);
    const formData = new FormData(formElement);
    startTransition(async () => {
      const result = project
        ? await updateProjectAction(formData)
        : await createProjectAction(formData);
      if (result.ok) {
        clean();
        notifySaved();
        toast({
          variant: "success",
          title: project ? messages.feedback.saved : messages.feedback.created,
        });
        announce(project ? messages.feedback.saved : messages.feedback.created);
        if (project) router.refresh();
        else router.push(`/projects/${result.data.ProjectId}`);
      } else {
        form.applyResult(result);
        setSummary(result.error.message);
        if (result.error.code === "CONFLICT") setConflict(true);
      }
    });
  };

  const onDelete = () => {
    if (!project) return;
    startTransition(async () => {
      const result = await deleteProjectAction({
        projectId: project.ProjectId,
        rowVer: project.RowVer,
      });
      setConfirmDelete(false);
      if (result.ok) {
        clean();
        notifySaved();
        toast({ variant: "success", title: messages.feedback.deleted });
        announce(messages.feedback.deleted);
        router.push("/projects");
      } else {
        setSummary(result.error.message);
        if (result.error.code === "CONFLICT") setConflict(true);
      }
    });
  };

  const back = () => {
    if (isDirty) {
      pendingNavRef.current = () => router.push("/projects");
      setShowUnsaved(true);
    } else {
      router.push("/projects");
    }
  };

  return (
    <form
      key={`${project?.ProjectId ?? "new"}:${formSeq}`}
      ref={formRef}
      noValidate
      onBlur={canEdit ? form.onBlur : undefined}
      onSubmit={onSubmit}
      onChange={canEdit ? () => setIsDirty(true) : undefined}
      data-testid="project-form"
      className="flex flex-col gap-6 pb-8"
    >
      <ErrorSummary message={summary} />
      {conflict ? (
        <div>
          <Button type="button" variant="secondary" onClick={reload}>
            {messages.projects.reload}
          </Button>
        </div>
      ) : null}
      {project ? (
        <>
          <input type="hidden" name="projectId" value={project.ProjectId} />
          <input type="hidden" name="rowVer" value={shownRowVer} />
          <StoredDates
            dates={{
              startDate: project.StartDate,
              endDate: project.EndDate,
              estimatedCompletionDate: project.EstimatedCompletionDate,
            }}
          />
        </>
      ) : null}

      <SharedToolbarScope>
        <fieldset disabled={!canEdit} className="flex flex-col gap-6">
          <SharedEditorToolbar />
          <Panel id="charter-heading" title="Project Identity">
            <Field
              label={messages.projects.name}
              name="projectName"
              errors={form.errors.projectName}
            >
              <Input name="projectName" defaultValue={project?.ProjectName ?? ""} />
            </Field>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                label={messages.projects.manager}
                name="projectManager"
                errors={form.errors.projectManager}
              >
                <PersonPicker
                  personIdName="projectManagerPersonId"
                  textName="projectManager"
                  defaultPersonId={project?.ProjectManagerPersonId}
                  defaultPersonName={project?.ProjectManagerPersonName}
                  defaultText={project?.ProjectManager}
                  onSelect={canEdit ? () => setIsDirty(true) : undefined}
                />
              </Field>
              <Field
                label={messages.projects.businessAnalyst}
                name="businessAnalyst"
                errors={form.errors.businessAnalyst}
              >
                <PersonPicker
                  personIdName="businessAnalystPersonId"
                  textName="businessAnalyst"
                  defaultPersonId={project?.BusinessAnalystPersonId}
                  defaultPersonName={project?.BusinessAnalystPersonName}
                  defaultText={project?.BusinessAnalyst}
                  onSelect={canEdit ? () => setIsDirty(true) : undefined}
                />
              </Field>
              <Field
                label={messages.projects.sponsor}
                name="projectSponsor"
                errors={form.errors.projectSponsor}
              >
                <PersonPicker
                  personIdName="projectSponsorPersonId"
                  textName="projectSponsor"
                  defaultPersonId={project?.ProjectSponsorPersonId}
                  defaultPersonName={project?.ProjectSponsorPersonName}
                  defaultText={project?.ProjectSponsor}
                  onSelect={canEdit ? () => setIsDirty(true) : undefined}
                />
              </Field>
              <Field
                label={messages.projects.dateOfProject}
                name="dateOfProject"
                errors={form.errors.dateOfProject}
              >
                <DatePicker
                  name="dateOfProject"
                  defaultValue={toDateInput(project?.DateOfProject)}
                />
              </Field>
            </div>
            <Field label={messages.projects.mandate} name="mandate" errors={form.errors.mandate}>
              <RichTextEditor name="mandate" defaultValue={project?.Mandate} />
            </Field>
            <Field
              label={messages.projects.problemStatement}
              name="problemStatement"
              errors={form.errors.problemStatement}
            >
              <RichTextEditor name="problemStatement" defaultValue={project?.ProblemStatement} />
            </Field>
            <Field label={messages.projects.currentState} name="currentState">
              <RichTextEditor name="currentState" defaultValue={project?.CurrentState} />
            </Field>
            <Field label={messages.projects.futureState} name="futureState">
              <RichTextEditor name="futureState" defaultValue={project?.FutureState} />
            </Field>
            <Field label={messages.projects.userImpact} name="userImpact">
              <RichTextEditor name="userImpact" defaultValue={project?.UserImpact} />
            </Field>
          </Panel>

          <Panel
            id="business-case-heading"
            title={messages.projects.businessCaseSection}
            testId="project-business-case"
            collapsible
            defaultOpen={hasBusinessCase}
          >
            {/* Tells the proc the field was on screen: without it a datasheet cell edit, which saves
              the whole row, would reach the same proc and read as "no objectives". */}
            <input type="hidden" name="objectiveAlignmentSet" value="on" />
            <Field
              label={messages.projects.objectiveAlignment}
              name="objectiveAlignment[]"
              errors={form.errors["objectiveAlignment[]"]}
            >
              <LabelMultiSelect
                list="project.objective-alignment"
                name="objectiveAlignment[]"
                defaultValue={project?.ObjectiveAlignment ?? []}
                disabled={!canEdit}
                removeLabel={messages.projects.removeObjective}
                emptyPlaceholder={messages.projects.objectiveAlignmentEmpty}
                onChange={() => setIsDirty(true)}
              />
            </Field>
            <Field
              label={messages.projects.doNothing}
              name="doNothing"
              errors={form.errors.doNothing}
            >
              <RichTextEditor name="doNothing" defaultValue={project?.DoNothing} />
            </Field>
            <Field
              label={messages.projects.alternativeSolutions}
              name="alternativeSolutions"
              errors={form.errors.alternativeSolutions}
            >
              <RichTextEditor
                name="alternativeSolutions"
                defaultValue={project?.AlternativeSolutions}
              />
            </Field>
            <Field
              label={messages.projects.expectedBenefits}
              name="expectedBenefits"
              errors={form.errors.expectedBenefits}
            >
              <RichTextEditor name="expectedBenefits" defaultValue={project?.ExpectedBenefits} />
            </Field>
            <Field
              label={messages.projects.successMetrics}
              name="successMetrics"
              errors={form.errors.successMetrics}
            >
              <RichTextEditor name="successMetrics" defaultValue={project?.SuccessMetrics} />
            </Field>
            <Field
              label={messages.projects.estimatedRoi}
              name="estimatedRoi"
              errors={form.errors.estimatedRoi}
            >
              <Input
                name="estimatedRoi"
                defaultValue={project?.EstimatedRoi ?? ""}
                placeholder={messages.projects.estimatedRoiPlaceholder}
              />
            </Field>
          </Panel>

          <Panel
            id="project-scope-heading"
            title={messages.projects.scopeSection}
            testId="project-scope"
            collapsible
            defaultOpen={hasScope}
          >
            <Field
              label={messages.projects.projectScope}
              name="projectScope"
              errors={form.errors.projectScope}
            >
              <RichTextEditor name="projectScope" defaultValue={project?.ProjectScope} />
            </Field>
            <Field
              label={messages.projects.keyDependencies}
              name="keyDependencies"
              errors={form.errors.keyDependencies}
            >
              <RichTextEditor name="keyDependencies" defaultValue={project?.KeyDependencies} />
            </Field>
          </Panel>

          {milestones}

          <Panel id="schedule-heading" title={messages.projects.scheduleSection}>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                label={messages.projects.phase}
                name="projectPhase"
                errors={form.errors.projectPhase}
              >
                <ListSelect
                  list="project.phase"
                  current={project?.ProjectPhase}
                  name="projectPhase"
                  defaultValue={project?.ProjectPhase ?? ""}
                >
                  <option value="">{messages.projects.none}</option>
                </ListSelect>
              </Field>
              <Field
                label={messages.projects.status}
                name="projectStatus"
                errors={form.errors.projectStatus}
              >
                <ListSelect
                  list="project.status"
                  current={project?.ProjectStatus}
                  name="projectStatus"
                  defaultValue={project?.ProjectStatus ?? ""}
                >
                  <option value="">{messages.projects.none}</option>
                </ListSelect>
              </Field>
              <Field
                label={messages.projects.startDate}
                name="startDate"
                errors={form.errors.startDate}
              >
                <DatePicker name="startDate" defaultValue={toDateInput(project?.StartDate)} />
              </Field>
              <Field label={messages.projects.endDate} name="endDate" errors={form.errors.endDate}>
                <DatePicker name="endDate" defaultValue={toDateInput(project?.EndDate)} />
              </Field>
              <Field
                label={messages.projects.estimatedCompletion}
                name="estimatedCompletionDate"
                errors={form.errors.estimatedCompletionDate}
              >
                <DatePicker
                  name="estimatedCompletionDate"
                  defaultValue={toDateInput(project?.EstimatedCompletionDate)}
                />
              </Field>
              <Field
                label={messages.keyDeliverables.schedule.workingDays}
                name="workingDaysMode"
                errors={form.errors.workingDaysMode}
              >
                <Select
                  name="workingDaysMode"
                  data-testid="project-working-days"
                  defaultValue={project?.WorkingDaysMode ?? "Calendar"}
                >
                  {WORKING_DAYS_MODES.map((mode) => (
                    <option key={mode} value={mode}>
                      {messages.keyDeliverables.schedule.workingDaysModes[mode]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field
                label={messages.keyDeliverables.schedule.rollupMode}
                name="progressRollupMode"
                errors={form.errors.progressRollupMode}
              >
                <Select
                  name="progressRollupMode"
                  data-testid="project-rollup-mode"
                  defaultValue={project?.ProgressRollupMode ?? "Duration"}
                >
                  {PROGRESS_ROLLUP_MODES.map((mode) => (
                    <option key={mode} value={mode}>
                      {messages.keyDeliverables.schedule.rollupModes[mode]}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label={messages.projects.statusComments} name="projectStatusCom">
              <Textarea name="projectStatusCom" defaultValue={project?.ProjectStatusCom ?? ""} />
            </Field>
          </Panel>

          <Panel id="details-heading" title={messages.projects.detailsSection}>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                label={messages.projects.priority}
                name="projectPriority"
                errors={form.errors.projectPriority}
              >
                <ListSelect
                  list="project.priority"
                  current={project?.ProjectPriority}
                  name="projectPriority"
                  defaultValue={project?.ProjectPriority ?? ""}
                >
                  <option value="">{messages.projects.none}</option>
                </ListSelect>
              </Field>
              <Field
                label={messages.projects.riskLevel}
                name="riskLevel"
                errors={form.errors.riskLevel}
              >
                <ListSelect
                  list="project.risk-level"
                  current={project?.RiskLevel}
                  name="riskLevel"
                  defaultValue={project?.RiskLevel ?? ""}
                >
                  <option value="">{messages.projects.none}</option>
                </ListSelect>
              </Field>
              <Field
                label={messages.projects.existingBusinessModel}
                name="existBusMod"
                errors={form.errors.existBusMod}
              >
                <Input name="existBusMod" defaultValue={project?.ExistBusMod ?? ""} />
              </Field>
            </div>
            <Field label={messages.projects.docs} name="projectDocs">
              <Textarea name="projectDocs" defaultValue={project?.ProjectDocs ?? ""} />
            </Field>
            <Switch
              name="similarProject"
              label={messages.projects.similarProject}
              defaultChecked={project?.SimilarProject ?? false}
            />
          </Panel>

          <Panel id="financing-heading" title={messages.projects.financingSection}>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Switch name="do" label={messages.projects.flagDo} defaultChecked={project?.DO} />
              <Switch name="da" label={messages.projects.flagDa} defaultChecked={project?.DA} />
              <Switch name="das" label={messages.projects.flagDas} defaultChecked={project?.DAS} />
              <Switch name="a1" label={messages.projects.flagA1} defaultChecked={project?.A1} />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                label={messages.projects.poRequisitionStatus}
                name="poRequisitionStatus"
                errors={form.errors.poRequisitionStatus}
              >
                <ListSelect
                  list="project.po-requisition-status"
                  current={project?.PoRequisitionStatus}
                  name="poRequisitionStatus"
                  defaultValue={project?.PoRequisitionStatus ?? ""}
                >
                  <option value="">{messages.projects.none}</option>
                </ListSelect>
              </Field>
              <Field
                label={messages.projects.requisitionStatus}
                name="requisitionStatus"
                errors={form.errors.requisitionStatus}
              >
                <ListSelect
                  list="project.requisition-status"
                  current={project?.RequisitionStatus}
                  name="requisitionStatus"
                  defaultValue={project?.RequisitionStatus ?? ""}
                >
                  <option value="">{messages.projects.none}</option>
                </ListSelect>
              </Field>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                label={messages.projects.financingSource}
                name="financingSource"
                errors={form.errors.financingSource}
              >
                <Input name="financingSource" defaultValue={project?.FinancingSource ?? ""} />
              </Field>
              <Field
                label={messages.projects.financingCost}
                name="financingCost"
                errors={form.errors.financingCost}
              >
                <Input
                  name="financingCost"
                  inputMode="decimal"
                  defaultValue={project?.FinancingCost ?? ""}
                />
              </Field>
              <Field
                label={messages.projects.recurrentCost}
                name="recurrentCost"
                errors={form.errors.recurrentCost}
              >
                <Input
                  name="recurrentCost"
                  inputMode="decimal"
                  defaultValue={project?.RecurrentCost ?? ""}
                />
              </Field>
            </div>
            <Switch
              name="purchaseEquipment"
              label={messages.projects.purchaseEquipment}
              defaultChecked={project?.PurchaseEquipment}
            />
            <Field label={messages.projects.equipmentNotes} name="equipmentNotes">
              <Textarea name="equipmentNotes" defaultValue={project?.EquipmentNotes ?? ""} />
            </Field>
          </Panel>
        </fieldset>
      </SharedToolbarScope>

      <div className="flex flex-wrap items-center gap-2">
        {canEdit ? (
          <Button type="submit" pending={pending} data-testid="project-save">
            {messages.actions.save}
          </Button>
        ) : null}
        <Button type="button" variant="secondary" onClick={back}>
          {messages.actions.cancel}
        </Button>
        {project && canDelete ? (
          <Button
            type="button"
            variant="danger"
            data-testid="project-delete"
            onClick={() => setConfirmDelete(true)}
          >
            {messages.actions.delete}
          </Button>
        ) : null}
      </div>

      {project ? (
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title={messages.confirmDelete.title(messages.projects.entity, project.ProjectName)}
          body={messages.confirmDelete.body}
          confirmLabel={messages.actions.delete}
          onConfirm={onDelete}
          pending={pending}
        />
      ) : null}
      <ConfirmDialog
        open={showUnsaved}
        onOpenChange={(open) => {
          setShowUnsaved(open);
          if (!open) pendingNavRef.current = null;
        }}
        title={messages.feedback.unsavedChangesTitle}
        body={messages.feedback.unsavedChangesBody}
        confirmLabel={messages.feedback.discard}
        onConfirm={discardAndNavigate}
      />
    </form>
  );
}
