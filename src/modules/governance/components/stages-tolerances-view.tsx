"use client";

import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/states";
import { list as listMessages } from "@/lib/messages/common";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Input, Select, Textarea } from "@/components/ui/form/inputs";
import { useUnsavedChangesGuard } from "@/components/ui/form/use-unsaved-changes-guard";
import { notifySaved } from "@/lib/cross-window";
import { formatDate } from "@/lib/format";
import { actions as actionsMessages, errors as errorsMessages } from "@/lib/messages/common";
import { governance as governanceMessages } from "@/lib/messages/governance";
import { useEditRowVer } from "@/lib/use-edit-row-version";
import {
  authorizeStageGateAction,
  createProjectStageAction,
  deleteProjectStageAction,
  deleteToleranceAction,
  setToleranceAction,
  updateProjectStageAction,
} from "../actions";
import {
  AMBER_AT_PCT,
  readTolerance,
  toleranceSentences,
  type ToleranceSubject,
} from "../domain/tolerance-calc";
import { HealthTrigger } from "./health-trigger";
import {
  RAG_STATUSES,
  STAGE_KINDS,
  STAGE_NAME_MAX,
  STAGE_STATUSES,
  type ProjectStage,
  type RagStatus,
  type StageKind,
  type StageStatus,
  type Tolerance,
} from "../schemas/stage-tolerance";

const L = governanceMessages.stages;
const causesMessages = governanceMessages.causes;

export interface DecisionOption {
  id: number;
  label: string;
}

const ragClass: Record<RagStatus, string> = {
  Green: "bg-success-soft text-success",
  Amber: "bg-warning-soft text-warning",
  Red: "bg-danger-soft text-danger",
};

const dateValue = (value: Date | null) => (value ? formatDate(value) : "");

const toDate = (value: string) => (value.trim() === "" ? null : new Date(`${value}T00:00:00Z`));

const toNumber = (value: string) => (value.trim() === "" ? null : Number(value));

function RagBadge({ status }: { status: RagStatus | null }) {
  const className = status ? ragClass[status] : "bg-surface-raised text-ink-muted";
  return (
    <span
      data-testid="tolerance-rag"
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${className}`}
    >
      {status ? L.rag[status] : L.rag.unset}
    </span>
  );
}

/** A level's reading, pressed for the sentences that explain it. */
function ToleranceRag({ level, subject }: { level: string; subject: ToleranceSubject }) {
  const [open, setOpen] = useState(false);
  const status = readTolerance(subject).overall;
  if (!status) return <RagBadge status={null} />;
  return (
    <HealthTrigger
      pill={<RagBadge status={status} />}
      label={causesMessages.toleranceOpen(level, L.rag[status])}
      title={causesMessages.toleranceTitle(level)}
      open={open}
      onOpen={() => setOpen(true)}
      onClose={() => setOpen(false)}
      testId="tolerance-open"
    >
      <ul data-testid="tolerance-reasons" className="flex flex-col gap-2 text-sm text-ink">
        {toleranceSentences(subject).map((sentence) => (
          <li key={sentence}>{sentence}</li>
        ))}
      </ul>
    </HealthTrigger>
  );
}

// ---------------------------------------------------------------------------
// Stage form
// ---------------------------------------------------------------------------

interface StageFormState {
  name: string;
  stageKind: StageKind;
  status: StageStatus;
  plannedStart: string;
  plannedEnd: string;
  actualStart: string;
  actualEnd: string;
  baselineBudget: string;
  objectives: string;
}

const emptyStageForm: StageFormState = {
  name: "",
  stageKind: "Delivery",
  status: "Planned",
  plannedStart: "",
  plannedEnd: "",
  actualStart: "",
  actualEnd: "",
  baselineBudget: "",
  objectives: "",
};

const stageFormOf = (stage: ProjectStage): StageFormState => ({
  name: stage.name,
  stageKind: stage.stageKind,
  status: stage.status,
  plannedStart: dateValue(stage.plannedStart),
  plannedEnd: dateValue(stage.plannedEnd),
  actualStart: dateValue(stage.actualStart),
  actualEnd: dateValue(stage.actualEnd),
  baselineBudget: stage.baselineBudget == null ? "" : String(stage.baselineBudget),
  objectives: stage.objectives ?? "",
});

function StageForm({
  initial,
  rowVer = 0,
  pending,
  onCancel,
  onSubmit,
}: {
  initial: StageFormState;
  rowVer?: number;
  pending: boolean;
  onCancel: () => void;
  onSubmit: (form: StageFormState, rowVer: number) => void;
}) {
  const [form, setForm] = useState(initial);
  const openedVer = useEditRowVer(rowVer, initial);
  const set = <K extends keyof StageFormState>(key: K, value: StageFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  return (
    <div className="mt-4 grid gap-4 sm:grid-cols-2">
      <Field label={L.name} name="name">
        <Input
          value={form.name}
          maxLength={STAGE_NAME_MAX}
          onChange={(e) => set("name", e.target.value)}
        />
      </Field>
      <Field label={L.kind} name="stageKind">
        <Select
          value={form.stageKind}
          onChange={(e) => set("stageKind", e.target.value as StageKind)}
        >
          {STAGE_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {L.kinds[kind]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={L.status} name="status">
        <Select value={form.status} onChange={(e) => set("status", e.target.value as StageStatus)}>
          {STAGE_STATUSES.map((status) => (
            <option key={status} value={status}>
              {L.statuses[status]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={L.baselineBudget} name="baselineBudget">
        <Input
          type="number"
          min={0}
          step="0.01"
          value={form.baselineBudget}
          onChange={(e) => set("baselineBudget", e.target.value)}
        />
      </Field>
      <Field label={L.plannedStart} name="plannedStart">
        <Input
          type="date"
          value={form.plannedStart}
          onChange={(e) => set("plannedStart", e.target.value)}
        />
      </Field>
      <Field label={L.plannedEnd} name="plannedEnd">
        <Input
          type="date"
          value={form.plannedEnd}
          onChange={(e) => set("plannedEnd", e.target.value)}
        />
      </Field>
      <Field label={L.actualStart} name="actualStart">
        <Input
          type="date"
          value={form.actualStart}
          onChange={(e) => set("actualStart", e.target.value)}
        />
      </Field>
      <Field label={L.actualEnd} name="actualEnd">
        <Input
          type="date"
          value={form.actualEnd}
          onChange={(e) => set("actualEnd", e.target.value)}
        />
      </Field>
      <div className="sm:col-span-2">
        <Field label={L.objectives} name="objectives">
          <Textarea
            value={form.objectives}
            rows={3}
            onChange={(e) => set("objectives", e.target.value)}
          />
        </Field>
      </div>
      <div className="flex items-center gap-3 sm:col-span-2">
        <Button type="button" pending={pending} onClick={() => onSubmit(form, openedVer)}>
          {actionsMessages.save}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {actionsMessages.cancel}
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tolerance form
// ---------------------------------------------------------------------------

interface ToleranceFormState {
  timePlusDays: string;
  timeMinusDays: string;
  costPlusPct: string;
  costMinusPct: string;
  costPlusAmount: string;
  costMinusAmount: string;
  scopeTolerance: string;
  qualityTolerance: string;
  riskTolerance: string;
  benefitTolerance: string;
  manualStatus: "" | RagStatus;
  statusNotes: string;
}

const emptyToleranceForm: ToleranceFormState = {
  timePlusDays: "",
  timeMinusDays: "",
  costPlusPct: "",
  costMinusPct: "",
  costPlusAmount: "",
  costMinusAmount: "",
  scopeTolerance: "",
  qualityTolerance: "",
  riskTolerance: "",
  benefitTolerance: "",
  manualStatus: "",
  statusNotes: "",
};

const num = (value: number | null) => (value == null ? "" : String(value));

const toleranceFormOf = (tolerance: Tolerance): ToleranceFormState => ({
  timePlusDays: num(tolerance.timePlusDays),
  timeMinusDays: num(tolerance.timeMinusDays),
  costPlusPct: num(tolerance.costPlusPct),
  costMinusPct: num(tolerance.costMinusPct),
  costPlusAmount: num(tolerance.costPlusAmount),
  costMinusAmount: num(tolerance.costMinusAmount),
  scopeTolerance: tolerance.scopeTolerance ?? "",
  qualityTolerance: tolerance.qualityTolerance ?? "",
  riskTolerance: tolerance.riskTolerance ?? "",
  benefitTolerance: tolerance.benefitTolerance ?? "",
  manualStatus: tolerance.manualStatus ?? "",
  statusNotes: tolerance.statusNotes ?? "",
});

interface ToleranceVersion {
  toleranceId: number | null;
  rowVer: number | null;
}

function ToleranceForm({
  initial,
  version,
  pending,
  onCancel,
  onSubmit,
}: {
  initial: ToleranceFormState;
  version: ToleranceVersion;
  pending: boolean;
  onCancel: () => void;
  onSubmit: (form: ToleranceFormState, version: ToleranceVersion) => void;
}) {
  const [form, setForm] = useState(initial);
  const [toleranceId] = useState(version.toleranceId);
  const rowVer = useEditRowVer(version.rowVer, initial);
  const set = <K extends keyof ToleranceFormState>(key: K, value: ToleranceFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const numberField = (key: keyof ToleranceFormState, label: string, step: string) => (
    <Field label={label} name={key}>
      <Input
        type="number"
        min={0}
        step={step}
        value={form[key] as string}
        onChange={(e) => set(key, e.target.value as ToleranceFormState[typeof key])}
      />
    </Field>
  );

  const textField = (key: keyof ToleranceFormState, label: string) => (
    <Field label={label} name={key}>
      <Textarea
        value={form[key] as string}
        rows={2}
        onChange={(e) => set(key, e.target.value as ToleranceFormState[typeof key])}
      />
    </Field>
  );

  return (
    <div className="mt-3 grid gap-4 sm:grid-cols-2">
      {numberField("timePlusDays", L.tolerance.timePlusDays, "1")}
      {numberField("timeMinusDays", L.tolerance.timeMinusDays, "1")}
      {numberField("costPlusPct", L.tolerance.costPlusPct, "0.01")}
      {numberField("costMinusPct", L.tolerance.costMinusPct, "0.01")}
      {numberField("costPlusAmount", L.tolerance.costPlusAmount, "0.01")}
      {numberField("costMinusAmount", L.tolerance.costMinusAmount, "0.01")}
      {textField("scopeTolerance", L.tolerance.scopeTolerance)}
      {textField("qualityTolerance", L.tolerance.qualityTolerance)}
      {textField("riskTolerance", L.tolerance.riskTolerance)}
      {textField("benefitTolerance", L.tolerance.benefitTolerance)}
      <Field label={L.tolerance.manualStatus} name="manualStatus">
        <Select
          value={form.manualStatus}
          onChange={(e) => set("manualStatus", e.target.value as "" | RagStatus)}
        >
          <option value="">{L.tolerance.notSet}</option>
          {RAG_STATUSES.map((status) => (
            <option key={status} value={status}>
              {L.rag[status]}
            </option>
          ))}
        </Select>
      </Field>
      <div className="sm:col-span-2">{textField("statusNotes", L.tolerance.statusNotes)}</div>
      <div className="flex items-center gap-3 sm:col-span-2">
        <Button
          type="button"
          pending={pending}
          onClick={() => onSubmit(form, { toleranceId, rowVer })}
        >
          {L.tolerance.save}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {actionsMessages.cancel}
        </Button>
      </div>
    </div>
  );
}

/**
 * One level's tolerances: the reading they give today, a summary of what the board allowed, and
 * the form while it is being set. It is declared here, not inside the view, so its form keeps
 * what has been typed into it across the view's own re-renders.
 */
function TolerancePanel({
  tolerance,
  level,
  subject,
  open,
  canEdit,
  canDelete,
  pending,
  onEdit,
  onCancel,
  onSave,
  onRemove,
}: {
  tolerance: Tolerance | null;
  /** Whose reading this is, as its dialog names it. */
  level: string;
  subject: ToleranceSubject;
  open: boolean;
  canEdit: boolean;
  canDelete: boolean;
  pending: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onSave: (form: ToleranceFormState, version: ToleranceVersion) => void;
  onRemove: (tolerance: Tolerance) => void;
}) {
  const reading = readTolerance(subject);
  return (
    <div className="mt-4 border-t border-line pt-4">
      <div className="flex flex-wrap items-center gap-3">
        <h4 className="text-xs font-semibold tracking-wide text-ink-muted uppercase">
          {L.tolerance.title}
        </h4>
        <ToleranceRag level={level} subject={subject} />
        {reading.needsException ? (
          <span className="text-xs text-ink-muted">{L.rag.exceptionHelp(AMBER_AT_PCT)}</span>
        ) : null}
        {canEdit && !open ? (
          <Button type="button" variant="ghost" onClick={onEdit}>
            {L.tolerance.edit}
          </Button>
        ) : null}
        {canDelete && tolerance && !open ? (
          <Button type="button" variant="ghost" onClick={() => onRemove(tolerance)}>
            {L.tolerance.remove}
          </Button>
        ) : null}
      </div>
      {!tolerance && !open ? (
        <p className="mt-2 text-sm text-ink-muted">{L.tolerance.none}</p>
      ) : null}
      {tolerance && !open ? (
        <dl className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <div className="flex gap-2">
            <dt className="text-ink-muted">{L.tolerance.time}</dt>
            <dd className="text-ink">
              {tolerance.timePlusDays == null
                ? L.tolerance.notSet
                : L.tolerance.daysLate(tolerance.timePlusDays)}
            </dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-ink-muted">{L.tolerance.cost}</dt>
            <dd className="text-ink">
              {reading.cost.allowance == null ? L.tolerance.notSet : reading.cost.allowance}
            </dd>
          </div>
        </dl>
      ) : null}
      {open ? (
        <ToleranceForm
          initial={tolerance ? toleranceFormOf(tolerance) : emptyToleranceForm}
          version={{
            toleranceId: tolerance?.toleranceId ?? null,
            rowVer: tolerance?.rowVer ?? null,
          }}
          pending={pending}
          onCancel={onCancel}
          onSubmit={onSave}
        />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The page's view
// ---------------------------------------------------------------------------

/**
 * Stages and tolerances: the management stages a project is run in, each with the tolerances the
 * board set on it and the reading those tolerances give today. The reading itself comes from the
 * pure evaluator, so this view never decides what Amber means.
 *
 * Everything here is a Manager's to change; a Viewer or Contributor sees the same page without
 * the controls, and each proc asks again.
 */
export function StagesTolerancesView({
  projectId,
  stages: initialStages,
  tolerances: initialTolerances,
  decisions,
  canCreate,
  canEdit,
  canDelete,
  transfer,
}: {
  projectId: number;
  stages: ProjectStage[];
  tolerances: Tolerance[];
  decisions: DecisionOption[];
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  /** Save a copy / Bring one in, beside New stage. */
  transfer?: React.ReactNode;
}) {
  const [stages, setStages] = useState(initialStages);
  const [tolerances, setTolerances] = useState(initialTolerances);
  const [fromServer, setFromServer] = useState({
    stages: initialStages,
    tolerances: initialTolerances,
  });
  const [error, setError] = useState<string | null>(null);
  const [addingStage, setAddingStage] = useState(false);
  const [editingStageId, setEditingStageId] = useState<number | null>(null);
  const [editingToleranceFor, setEditingToleranceFor] = useState<number | "project" | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();

  useUnsavedChangesGuard(addingStage || editingStageId !== null || editingToleranceFor !== null);

  /**
   * This view keeps its own copy of the stages so an edit shows at once. An import rewrites the
   * register wholesale and asks the page to refresh, so whenever the server sends different rows
   * the copy is replaced: without this, imported stages stay invisible and edits to the ones on
   * screen fail on a row version the server has already moved past.
   */
  if (fromServer.stages !== initialStages || fromServer.tolerances !== initialTolerances) {
    setFromServer({ stages: initialStages, tolerances: initialTolerances });
    setStages(initialStages);
    setTolerances(initialTolerances);
  }

  const toleranceOf = useMemo(() => {
    const byStage = new Map<number | "project", Tolerance>();
    for (const tolerance of tolerances) {
      if (tolerance.stageId != null) byStage.set(tolerance.stageId, tolerance);
      else if (tolerance.keyDeliverableId == null) byStage.set("project", tolerance);
    }
    return byStage;
  }, [tolerances]);

  function run(work: () => Promise<void>) {
    setError(null);
    start(async () => {
      try {
        await work();
      } catch {
        setError(errorsMessages.INTERNAL);
      }
    });
  }

  const stageInput = (form: StageFormState) => ({
    name: form.name,
    stageKind: form.stageKind,
    status: form.status,
    plannedStart: toDate(form.plannedStart),
    plannedEnd: toDate(form.plannedEnd),
    actualStart: toDate(form.actualStart),
    actualEnd: toDate(form.actualEnd),
    baselineBudget: toNumber(form.baselineBudget),
    objectives: form.objectives,
  });

  const toleranceInput = (form: ToleranceFormState) => ({
    timePlusDays: toNumber(form.timePlusDays),
    timeMinusDays: toNumber(form.timeMinusDays),
    costPlusPct: toNumber(form.costPlusPct),
    costMinusPct: toNumber(form.costMinusPct),
    costPlusAmount: toNumber(form.costPlusAmount),
    costMinusAmount: toNumber(form.costMinusAmount),
    scopeTolerance: form.scopeTolerance,
    qualityTolerance: form.qualityTolerance,
    riskTolerance: form.riskTolerance,
    benefitTolerance: form.benefitTolerance,
    manualStatus: form.manualStatus === "" ? null : form.manualStatus,
    statusNotes: form.statusNotes,
  });

  useUnsavedChangesGuard(addingStage || editingStageId !== null || editingToleranceFor !== null);

  function createStage(form: StageFormState) {
    run(async () => {
      const result = await createProjectStageAction({ projectId, ...stageInput(form) });
      if (!result.ok) return setError(result.error.message);
      setStages((rows) => [...rows, result.data].sort((a, b) => a.stageNumber - b.stageNumber));
      setAddingStage(false);
      notifySaved();
      router.refresh();
    });
  }

  function saveStage(stage: ProjectStage, form: StageFormState, rowVer: number) {
    run(async () => {
      const result = await updateProjectStageAction({
        stageId: stage.stageId,
        rowVer,
        ...stageInput(form),
      });
      if (!result.ok) return setError(result.error.message);
      const saved = result.data;
      setStages((rows) => rows.map((row) => (row.stageId === saved.stageId ? saved : row)));
      setEditingStageId(null);
      notifySaved();
      router.refresh();
    });
  }

  function authorize(stage: ProjectStage, gateDecisionId: number | null) {
    run(async () => {
      const result = await authorizeStageGateAction({
        stageId: stage.stageId,
        rowVer: stage.rowVer,
        gateDecisionId,
        status: gateDecisionId === null ? stage.status : "Authorized",
      });
      if (!result.ok) return setError(result.error.message);
      const saved = result.data;
      setStages((rows) => rows.map((row) => (row.stageId === saved.stageId ? saved : row)));
      notifySaved();
      router.refresh();
    });
  }

  function removeStage(stage: ProjectStage) {
    run(async () => {
      const result = await deleteProjectStageAction({
        stageId: stage.stageId,
        rowVer: stage.rowVer,
      });
      if (!result.ok) return setError(result.error.message);
      setStages((rows) => rows.filter((row) => row.stageId !== stage.stageId));
      notifySaved();
      router.refresh();
    });
  }

  function saveTolerance(
    key: number | "project",
    form: ToleranceFormState,
    version: ToleranceVersion,
  ) {
    run(async () => {
      const result = await setToleranceAction({
        projectId,
        ...version,
        stageId: key === "project" ? null : key,
        keyDeliverableId: null,
        ...toleranceInput(form),
      });
      if (!result.ok) return setError(result.error.message);
      const saved = result.data;
      setTolerances((rows) => [
        ...rows.filter((row) => row.toleranceId !== saved.toleranceId),
        saved,
      ]);
      setEditingToleranceFor(null);
      notifySaved();
      router.refresh();
    });
  }

  function removeTolerance(tolerance: Tolerance) {
    run(async () => {
      const result = await deleteToleranceAction({
        toleranceId: tolerance.toleranceId,
        rowVer: tolerance.rowVer,
      });
      if (!result.ok) return setError(result.error.message);
      setTolerances((rows) => rows.filter((row) => row.toleranceId !== tolerance.toleranceId));
      setEditingToleranceFor(null);
      notifySaved();
      router.refresh();
    });
  }

  function subjectFor(key: number | "project", stage: ProjectStage | null): ToleranceSubject {
    const tolerance = toleranceOf.get(key) ?? null;
    return {
      plannedEnd: stage?.plannedEnd ?? tolerance?.plannedEnd ?? null,
      forecastEnd: stage?.actualEnd ?? tolerance?.actualEnd ?? null,
      baselineBudget: stage?.baselineBudget ?? tolerance?.baselineBudget ?? null,
      // Only a stage rolls a forecast up from the budget lines placed in it; the project level
      // has none of its own, so its cost reading stays unread rather than borrowing a stage's.
      forecastCost: stage?.forecastSpend ?? null,
      timePlusDays: tolerance?.timePlusDays ?? null,
      timeMinusDays: tolerance?.timeMinusDays ?? null,
      costPlusPct: tolerance?.costPlusPct ?? null,
      costMinusPct: tolerance?.costMinusPct ?? null,
      costPlusAmount: tolerance?.costPlusAmount ?? null,
      costMinusAmount: tolerance?.costMinusAmount ?? null,
      manualStatus: tolerance?.manualStatus ?? null,
    };
  }

  return (
    <>
      <PageHeader
        title={L.title}
        action={
          <div className="flex flex-wrap gap-2">
            {transfer}
            {canCreate && !addingStage ? (
              <Button type="button" variant="secondary" onClick={() => setAddingStage(true)}>
                {L.newStage}
              </Button>
            ) : null}
          </div>
        }
      />
      <div data-testid="stages-tolerances" className="flex flex-col gap-3">
        <p className="text-sm text-ink-muted">{L.intro}</p>
        <ErrorSummary message={error} />

        <section className="rounded-xl border border-line bg-surface p-pad shadow-sm">
          <h3 className="text-heading font-semibold tracking-tight text-ink">
            {L.tolerance.projectScope}
          </h3>
          <TolerancePanel
            tolerance={toleranceOf.get("project") ?? null}
            level={causesMessages.projectLevel}
            subject={subjectFor("project", null)}
            open={editingToleranceFor === "project"}
            canEdit={canEdit}
            canDelete={canDelete}
            pending={pending}
            onEdit={() => setEditingToleranceFor("project")}
            onCancel={() => setEditingToleranceFor(null)}
            onSave={(form, version) => saveTolerance("project", form, version)}
            onRemove={removeTolerance}
          />
        </section>

        {stages.length === 0 && !addingStage ? (
          <EmptyState title={listMessages.emptyTitle} body={L.empty} />
        ) : null}

        {stages.map((stage) => (
          <section
            key={stage.stageId}
            data-testid="stage-card"
            className="rounded-xl border border-line bg-surface p-pad shadow-sm"
          >
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-semibold text-ink-muted">
                {L.stageNumber} {stage.stageNumber}
              </span>
              <h3 className="text-heading font-semibold tracking-tight text-ink">{stage.name}</h3>
              <span className="text-xs text-ink-muted">{L.kinds[stage.stageKind]}</span>
              <span className="text-xs text-ink-muted">{L.statuses[stage.status]}</span>
              <span className="text-xs text-ink-muted">
                {L.workPackages(stage.workPackageCount)}
              </span>
              {canEdit && editingStageId !== stage.stageId ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setEditingStageId(stage.stageId)}
                >
                  {L.editStage}
                </Button>
              ) : null}
              {canDelete ? (
                <Button type="button" variant="ghost" onClick={() => removeStage(stage)}>
                  {L.deleteStage}
                </Button>
              ) : null}
            </div>

            {editingStageId === stage.stageId ? (
              <StageForm
                initial={stageFormOf(stage)}
                rowVer={stage.rowVer}
                pending={pending}
                onCancel={() => setEditingStageId(null)}
                onSubmit={(form, rowVer) => saveStage(stage, form, rowVer)}
              />
            ) : (
              <dl className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                <div className="flex gap-2">
                  <dt className="text-ink-muted">{L.plannedStart}</dt>
                  <dd className="text-ink">
                    {dateValue(stage.plannedStart) || L.tolerance.notSet}
                  </dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-ink-muted">{L.plannedEnd}</dt>
                  <dd className="text-ink">{dateValue(stage.plannedEnd) || L.tolerance.notSet}</dd>
                </div>
              </dl>
            )}

            {canEdit ? (
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <span className="text-xs font-semibold tracking-wide text-ink-muted uppercase">
                  {L.gate.title}
                </span>
                <Select
                  aria-label={L.gate.decision}
                  value={stage.gateDecisionId == null ? "" : String(stage.gateDecisionId)}
                  onChange={(e) =>
                    authorize(stage, e.target.value === "" ? null : Number(e.target.value))
                  }
                >
                  <option value="">{L.gate.noDecision}</option>
                  {decisions.map((decision) => (
                    <option key={decision.id} value={decision.id}>
                      {decision.label}
                    </option>
                  ))}
                </Select>
                <span className="text-xs text-ink-muted">
                  {stage.authorizedAtUtc
                    ? `${L.gate.authorizedBy} ${dateValue(stage.authorizedAtUtc)}`
                    : L.gate.notAuthorized}
                </span>
              </div>
            ) : null}

            <TolerancePanel
              tolerance={toleranceOf.get(stage.stageId) ?? null}
              level={stage.name}
              subject={subjectFor(stage.stageId, stage)}
              open={editingToleranceFor === stage.stageId}
              canEdit={canEdit}
              canDelete={canDelete}
              pending={pending}
              onEdit={() => setEditingToleranceFor(stage.stageId)}
              onCancel={() => setEditingToleranceFor(null)}
              onSave={(form, version) => saveTolerance(stage.stageId, form, version)}
              onRemove={removeTolerance}
            />
          </section>
        ))}

        {canCreate ? (
          addingStage ? (
            <section className="rounded-xl border border-line bg-surface p-pad shadow-sm">
              <h3 className="text-heading font-semibold tracking-tight text-ink">{L.newStage}</h3>
              <StageForm
                initial={emptyStageForm}
                pending={pending}
                onCancel={() => setAddingStage(false)}
                onSubmit={createStage}
              />
            </section>
          ) : null
        ) : null}
      </div>
    </>
  );
}
