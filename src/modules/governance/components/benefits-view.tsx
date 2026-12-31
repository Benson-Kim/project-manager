"use client";

import { PageHeader } from "@/components/ui/page-header";
import { Toolbar } from "@/components/ui/toolbar";
import { listEmptyState } from "@/components/ui/states";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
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
  createFollowOnActionAction,
  createProjectBenefitAction,
  deleteFollowOnActionAction,
  deleteProjectBenefitAction,
  updateFollowOnActionAction,
  updateProjectBenefitAction,
} from "../actions";
import {
  BENEFIT_CATEGORIES,
  BENEFIT_STATUSES,
  FOLLOW_ON_ACTION_STATUSES,
  TITLE_MAX,
  VALUE_MAX,
  type BenefitCategory,
  type BenefitStatus,
  type FollowOnAction,
  type FollowOnActionStatus,
  type ProjectBenefit,
} from "../schemas/quality-benefits";
import { PersonPicker } from "@/modules/people/components/person-picker";
import type { PickerOption } from "./picker-option";
import { StakeholderField } from "./stakeholder-field";

const L = governanceMessages.benefits;
const F = L.followOn;

const dateValue = (value: Date | null) => (value ? formatDate(value) : "");

const toDate = (value: string) => (value.trim() === "" ? null : new Date(`${value}T00:00:00Z`));

const toId = (value: string) => (value === "" ? null : Number(value));

const idValue = (value: number | null) => (value == null ? "" : String(value));

function OptionSelect({
  value,
  options,
  emptyLabel,
  onChange,
}: {
  value: string;
  options: PickerOption[];
  emptyLabel: string;
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{emptyLabel}</option>
      {options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.label}
        </option>
      ))}
    </Select>
  );
}

// ---------------------------------------------------------------------------
// Benefit form
// ---------------------------------------------------------------------------

interface BenefitFormState {
  title: string;
  category: BenefitCategory;
  objectiveId: string;
  ownerStakeholderId: string;
  baselineValue: string;
  targetValue: string;
  achievedToDate: string;
  residualExpected: string;
  netBenefitNotes: string;
  measurementMethod: string;
  nextReviewDate: string;
  status: BenefitStatus;
}

const emptyBenefitForm: BenefitFormState = {
  title: "",
  category: "Financial",
  objectiveId: "",
  ownerStakeholderId: "",
  baselineValue: "",
  targetValue: "",
  achievedToDate: "",
  residualExpected: "",
  netBenefitNotes: "",
  measurementMethod: "",
  nextReviewDate: "",
  status: "Planned",
};

const benefitFormOf = (benefit: ProjectBenefit): BenefitFormState => ({
  title: benefit.title,
  category: benefit.category,
  objectiveId: idValue(benefit.objectiveId),
  ownerStakeholderId: idValue(benefit.ownerStakeholderId),
  baselineValue: benefit.baselineValue ?? "",
  targetValue: benefit.targetValue ?? "",
  achievedToDate: benefit.achievedToDate ?? "",
  residualExpected: benefit.residualExpected ?? "",
  netBenefitNotes: benefit.netBenefitNotes ?? "",
  measurementMethod: benefit.measurementMethod ?? "",
  nextReviewDate: dateValue(benefit.nextReviewDate),
  status: benefit.status,
});

function BenefitForm({
  projectId,
  initial,
  rowVer = 0,
  objectives,
  stakeholders,
  pending,
  onCancel,
  onSubmit,
}: {
  projectId: number;
  initial: BenefitFormState;
  rowVer?: number;
  objectives: PickerOption[];
  stakeholders: PickerOption[];
  pending: boolean;
  onCancel: () => void;
  onSubmit: (form: BenefitFormState, rowVer: number) => void;
}) {
  const [form, setForm] = useState(initial);
  const openedVer = useEditRowVer(rowVer, initial);
  const set = <K extends keyof BenefitFormState>(key: K, value: BenefitFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const valueField = (key: keyof BenefitFormState, label: string) => (
    <Field label={label} name={key}>
      <Input
        value={form[key] as string}
        maxLength={VALUE_MAX}
        onChange={(e) => set(key, e.target.value as BenefitFormState[typeof key])}
      />
    </Field>
  );

  return (
    <div className="mt-4 grid gap-4 sm:grid-cols-2">
      <Field label={L.benefitTitle} name="title">
        <Input
          value={form.title}
          maxLength={TITLE_MAX}
          onChange={(e) => set("title", e.target.value)}
        />
      </Field>
      <Field label={L.category} name="category">
        <Select
          value={form.category}
          onChange={(e) => set("category", e.target.value as BenefitCategory)}
        >
          {BENEFIT_CATEGORIES.map((category) => (
            <option key={category} value={category}>
              {L.categories[category]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={L.objective} name="objectiveId">
        <OptionSelect
          value={form.objectiveId}
          options={objectives}
          emptyLabel={L.noObjective}
          onChange={(value) => set("objectiveId", value)}
        />
      </Field>
      <Field label={L.owner} name="ownerStakeholderId">
        <StakeholderField
          name="ownerStakeholderId"
          projectId={projectId}
          value={form.ownerStakeholderId}
          options={stakeholders}
          emptyLabel={L.noOwner}
          onChange={(value) => set("ownerStakeholderId", value)}
        />
      </Field>
      {valueField("baselineValue", L.baselineValue)}
      {valueField("targetValue", L.targetValue)}
      {valueField("achievedToDate", L.achievedToDate)}
      {valueField("residualExpected", L.residualExpected)}
      <Field label={L.nextReviewDate} name="nextReviewDate">
        <Input
          type="date"
          value={form.nextReviewDate}
          onChange={(e) => set("nextReviewDate", e.target.value)}
        />
      </Field>
      <Field label={L.status} name="status">
        <Select
          value={form.status}
          onChange={(e) => set("status", e.target.value as BenefitStatus)}
        >
          {BENEFIT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {L.statuses[status]}
            </option>
          ))}
        </Select>
      </Field>
      <div className="sm:col-span-2">
        <Field label={L.measurementMethod} name="measurementMethod">
          <Textarea
            value={form.measurementMethod}
            rows={2}
            onChange={(e) => set("measurementMethod", e.target.value)}
          />
        </Field>
      </div>
      <div className="sm:col-span-2">
        <Field label={L.netBenefitNotes} name="netBenefitNotes">
          <Textarea
            value={form.netBenefitNotes}
            rows={2}
            onChange={(e) => set("netBenefitNotes", e.target.value)}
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
// Follow-on action form
// ---------------------------------------------------------------------------

interface ActionFormState {
  title: string;
  stageId: string;
  riskIssueId: string;
  description: string;
  assignedOwner: string;
  ownerPersonId: string;
  targetDate: string;
  status: FollowOnActionStatus;
  handoverNotes: string;
}

const emptyActionForm: ActionFormState = {
  title: "",
  stageId: "",
  riskIssueId: "",
  description: "",
  assignedOwner: "",
  ownerPersonId: "",
  targetDate: "",
  status: "Open",
  handoverNotes: "",
};

const actionFormOf = (action: FollowOnAction): ActionFormState => ({
  title: action.title,
  stageId: idValue(action.stageId),
  riskIssueId: idValue(action.riskIssueId),
  description: action.description ?? "",
  assignedOwner: action.assignedOwner ?? "",
  ownerPersonId: idValue(action.ownerPersonId),
  targetDate: dateValue(action.targetDate),
  status: action.status,
  handoverNotes: action.handoverNotes ?? "",
});

function ActionForm({
  initial,
  rowVer = 0,
  stages,
  issues,
  pending,
  onCancel,
  onSubmit,
}: {
  initial: ActionFormState;
  rowVer?: number;
  stages: PickerOption[];
  issues: PickerOption[];
  pending: boolean;
  onCancel: () => void;
  onSubmit: (form: ActionFormState, rowVer: number) => void;
}) {
  const [form, setForm] = useState(initial);
  const openedVer = useEditRowVer(rowVer, initial);
  const set = <K extends keyof ActionFormState>(key: K, value: ActionFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  return (
    <div className="mt-4 grid gap-4 sm:grid-cols-2">
      <Field label={F.actionTitle} name="title">
        <Input
          value={form.title}
          maxLength={TITLE_MAX}
          onChange={(e) => set("title", e.target.value)}
        />
      </Field>
      <Field label={F.assignedOwner} name="assignedOwner">
        <PersonPicker
          personIdName="ownerPersonId"
          textName="assignedOwner"
          keepName
          maxLength={VALUE_MAX}
          defaultPersonId={Number(form.ownerPersonId) || null}
          defaultPersonName={form.assignedOwner}
          defaultText={form.assignedOwner}
          onValue={(assignedOwner, ownerPersonId) =>
            setForm((f) => ({ ...f, assignedOwner, ownerPersonId }))
          }
        />
      </Field>
      <Field label={F.stage} name="stageId">
        <OptionSelect
          value={form.stageId}
          options={stages}
          emptyLabel={F.noStage}
          onChange={(value) => set("stageId", value)}
        />
      </Field>
      <Field label={F.riskIssue} name="riskIssueId">
        <OptionSelect
          value={form.riskIssueId}
          options={issues}
          emptyLabel={F.noRiskIssue}
          onChange={(value) => set("riskIssueId", value)}
        />
      </Field>
      <Field label={F.targetDate} name="targetDate">
        <Input
          type="date"
          value={form.targetDate}
          onChange={(e) => set("targetDate", e.target.value)}
        />
      </Field>
      <Field label={F.status} name="status">
        <Select
          value={form.status}
          onChange={(e) => set("status", e.target.value as FollowOnActionStatus)}
        >
          {FOLLOW_ON_ACTION_STATUSES.map((status) => (
            <option key={status} value={status}>
              {F.statuses[status]}
            </option>
          ))}
        </Select>
      </Field>
      <div className="sm:col-span-2">
        <Field label={F.description} name="description">
          <Textarea
            value={form.description}
            rows={2}
            onChange={(e) => set("description", e.target.value)}
          />
        </Field>
      </div>
      <div className="sm:col-span-2">
        <Field label={F.handoverNotes} name="handoverNotes">
          <Textarea
            value={form.handoverNotes}
            rows={2}
            onChange={(e) => set("handoverNotes", e.target.value)}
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
// The page's view
// ---------------------------------------------------------------------------

/**
 * Benefits and follow-on actions: what the project is expected to deliver and how far it has got,
 * then the work it hands on at its close. The two registers share a page because the benefits
 * review reads both — a benefit still short of its target is usually handed on as an action.
 */
export function BenefitsView({
  projectId,
  benefits: initialBenefits,
  actions: initialActions,
  objectives,
  stakeholders,
  stages,
  issues,
  canCreate,
  canEdit,
  canDelete,
}: {
  projectId: number;
  benefits: ProjectBenefit[];
  actions: FollowOnAction[];
  objectives: PickerOption[];
  stakeholders: PickerOption[];
  stages: PickerOption[];
  issues: PickerOption[];
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const [benefits, setBenefits] = useState(initialBenefits);
  const [actions, setActions] = useState(initialActions);
  const [fromServer, setFromServer] = useState({
    benefits: initialBenefits,
    actions: initialActions,
  });
  const [error, setError] = useState<string | null>(null);
  const [addingBenefit, setAddingBenefit] = useState(false);
  const [editingBenefitId, setEditingBenefitId] = useState<number | null>(null);
  const [removingBenefit, setRemovingBenefit] = useState<ProjectBenefit | null>(null);
  const [addingAction, setAddingAction] = useState(false);
  const [editingActionId, setEditingActionId] = useState<number | null>(null);
  const [removingAction, setRemovingAction] = useState<FollowOnAction | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<"" | BenefitCategory>("");
  const [statusFilter, setStatusFilter] = useState<"" | BenefitStatus>("");
  const [actionStatusFilter, setActionStatusFilter] = useState<"" | FollowOnActionStatus>("");
  const [pending, start] = useTransition();
  const router = useRouter();

  if (fromServer.benefits !== initialBenefits || fromServer.actions !== initialActions) {
    setFromServer({ benefits: initialBenefits, actions: initialActions });
    setBenefits(initialBenefits);
    setActions(initialActions);
  }

  useUnsavedChangesGuard(
    addingBenefit || editingBenefitId !== null || addingAction || editingActionId !== null,
  );

  const shownBenefits = useMemo(
    () =>
      benefits.filter(
        (row) =>
          (categoryFilter === "" || row.category === categoryFilter) &&
          (statusFilter === "" || row.status === statusFilter),
      ),
    [benefits, categoryFilter, statusFilter],
  );

  const shownActions = useMemo(
    () =>
      actionStatusFilter === ""
        ? actions
        : actions.filter((row) => row.status === actionStatusFilter),
    [actions, actionStatusFilter],
  );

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

  const benefitInput = (form: BenefitFormState) => ({
    title: form.title,
    category: form.category,
    objectiveId: toId(form.objectiveId),
    ownerStakeholderId: toId(form.ownerStakeholderId),
    baselineValue: form.baselineValue,
    targetValue: form.targetValue,
    achievedToDate: form.achievedToDate,
    residualExpected: form.residualExpected,
    netBenefitNotes: form.netBenefitNotes,
    measurementMethod: form.measurementMethod,
    nextReviewDate: toDate(form.nextReviewDate),
    status: form.status,
  });

  const actionInput = (form: ActionFormState) => ({
    title: form.title,
    stageId: toId(form.stageId),
    riskIssueId: toId(form.riskIssueId),
    description: form.description,
    assignedOwner: form.assignedOwner,
    ownerPersonId: toId(form.ownerPersonId),
    targetDate: toDate(form.targetDate),
    status: form.status,
    handoverNotes: form.handoverNotes,
  });

  useUnsavedChangesGuard(
    addingBenefit || editingBenefitId !== null || addingAction || editingActionId !== null,
  );

  function createBenefit(form: BenefitFormState) {
    run(async () => {
      const result = await createProjectBenefitAction({ projectId, ...benefitInput(form) });
      if (!result.ok) return setError(result.error.message);
      setBenefits((rows) => [...rows, result.data]);
      setAddingBenefit(false);
      notifySaved();
      notifySaved();
      router.refresh();
    });
  }

  function saveBenefit(benefit: ProjectBenefit, form: BenefitFormState, rowVer: number) {
    run(async () => {
      const result = await updateProjectBenefitAction({
        benefitId: benefit.benefitId,
        rowVer,
        ...benefitInput(form),
      });
      if (!result.ok) return setError(result.error.message);
      const saved = result.data;
      setBenefits((rows) => rows.map((row) => (row.benefitId === saved.benefitId ? saved : row)));
      setEditingBenefitId(null);
      notifySaved();
      notifySaved();
      router.refresh();
    });
  }

  function removeBenefit(benefit: ProjectBenefit) {
    run(async () => {
      const result = await deleteProjectBenefitAction({
        benefitId: benefit.benefitId,
        rowVer: benefit.rowVer,
      });
      if (!result.ok) return setError(result.error.message);
      setBenefits((rows) => rows.filter((row) => row.benefitId !== benefit.benefitId));
      setRemovingBenefit(null);
      notifySaved();
      notifySaved();
      router.refresh();
    });
  }

  function createAction(form: ActionFormState) {
    run(async () => {
      const result = await createFollowOnActionAction({ projectId, ...actionInput(form) });
      if (!result.ok) return setError(result.error.message);
      setActions((rows) => [...rows, result.data]);
      setAddingAction(false);
      notifySaved();
      notifySaved();
      router.refresh();
    });
  }

  function saveAction(action: FollowOnAction, form: ActionFormState, rowVer: number) {
    run(async () => {
      const result = await updateFollowOnActionAction({
        followOnActionId: action.followOnActionId,
        rowVer,
        ...actionInput(form),
      });
      if (!result.ok) return setError(result.error.message);
      const saved = result.data;
      setActions((rows) =>
        rows.map((row) => (row.followOnActionId === saved.followOnActionId ? saved : row)),
      );
      setEditingActionId(null);
      notifySaved();
      notifySaved();
      router.refresh();
    });
  }

  function removeAction(action: FollowOnAction) {
    run(async () => {
      const result = await deleteFollowOnActionAction({
        followOnActionId: action.followOnActionId,
        rowVer: action.rowVer,
      });
      if (!result.ok) return setError(result.error.message);
      setActions((rows) => rows.filter((row) => row.followOnActionId !== action.followOnActionId));
      setRemovingAction(null);
      notifySaved();
      notifySaved();
      router.refresh();
    });
  }

  return (
    <>
      <PageHeader
        title={L.title}
        action={
          canCreate && !addingBenefit ? (
            <Button type="button" variant="secondary" onClick={() => setAddingBenefit(true)}>
              {L.newBenefit}
            </Button>
          ) : undefined
        }
      />
      <div data-testid="benefits" className="flex flex-col gap-3">
        <p className="text-sm text-ink-muted">{L.intro}</p>
        <ErrorSummary message={error} />

        <Toolbar>
          <label>
            <span className="sr-only">{L.filterCategory}</span>
            <Select
              data-testid="benefit-category-filter"
              className="w-auto"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as "" | BenefitCategory)}
            >
              <option value="">{L.allCategories}</option>
              {BENEFIT_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {L.categories[category]}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <span className="sr-only">{L.filterStatus}</span>
            <Select
              data-testid="benefit-status-filter"
              className="w-auto"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as "" | BenefitStatus)}
            >
              <option value="">{L.allStatuses}</option>
              {BENEFIT_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {L.statuses[status]}
                </option>
              ))}
            </Select>
          </label>
        </Toolbar>

        {addingBenefit ? (
          <section className="rounded-xl border border-line bg-surface p-pad shadow-sm">
            <h3 className="text-heading font-semibold tracking-tight text-ink">{L.newBenefit}</h3>
            <BenefitForm
              projectId={projectId}
              initial={emptyBenefitForm}
              objectives={objectives}
              stakeholders={stakeholders}
              pending={pending}
              onCancel={() => setAddingBenefit(false)}
              onSubmit={createBenefit}
            />
          </section>
        ) : null}

        {shownBenefits.length === 0 && !addingBenefit
          ? listEmptyState(Boolean(categoryFilter || statusFilter), L.empty)
          : null}

        {shownBenefits.map((benefit) => (
          <section
            key={benefit.benefitId}
            data-testid="benefit-card"
            className="rounded-xl border border-line bg-surface p-pad shadow-sm"
          >
            <div className="flex flex-wrap items-center gap-3">
              <h3 className="text-heading font-semibold tracking-tight text-ink">
                {benefit.title}
              </h3>
              <span className="text-xs text-ink-muted">{L.categories[benefit.category]}</span>
              <span className="text-xs text-ink-muted">{L.statuses[benefit.status]}</span>
              <span className="text-xs text-ink-muted">{benefit.ownerName ?? L.noOwner}</span>
              {canEdit && editingBenefitId !== benefit.benefitId ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setEditingBenefitId(benefit.benefitId)}
                >
                  {L.editBenefit}
                </Button>
              ) : null}
              {canDelete ? (
                <Button type="button" variant="ghost" onClick={() => setRemovingBenefit(benefit)}>
                  {L.deleteBenefit}
                </Button>
              ) : null}
            </div>

            {editingBenefitId === benefit.benefitId ? (
              <BenefitForm
                projectId={projectId}
                initial={benefitFormOf(benefit)}
                rowVer={benefit.rowVer}
                objectives={objectives}
                stakeholders={stakeholders}
                pending={pending}
                onCancel={() => setEditingBenefitId(null)}
                onSubmit={(form, rowVer) => saveBenefit(benefit, form, rowVer)}
              />
            ) : (
              <dl className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                <div className="flex gap-2">
                  <dt className="text-ink-muted">{L.targetValue}</dt>
                  <dd className="text-ink">{benefit.targetValue ?? L.notSet}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-ink-muted">{L.achievedToDate}</dt>
                  <dd className="text-ink">{benefit.achievedToDate ?? L.notSet}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-ink-muted">{L.objective}</dt>
                  <dd className="text-ink">{benefit.objectiveText ?? L.noObjective}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-ink-muted">{L.nextReviewDate}</dt>
                  <dd className="text-ink">{dateValue(benefit.nextReviewDate) || L.notSet}</dd>
                </div>
              </dl>
            )}
          </section>
        ))}

        <section className="rounded-xl border border-line bg-surface p-pad shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-heading font-semibold tracking-tight text-ink">{F.title}</h3>
            {canCreate && !addingAction ? (
              <Button type="button" variant="secondary" onClick={() => setAddingAction(true)}>
                {F.newAction}
              </Button>
            ) : null}
          </div>
          <p className="mt-1 text-sm text-ink-muted">{F.intro}</p>

          <div className="mt-3 flex flex-wrap items-center gap-3">
            <label>
              <span className="sr-only">{F.filterStatus}</span>
              <Select
                data-testid="follow-on-status-filter"
                className="w-auto"
                value={actionStatusFilter}
                onChange={(e) => setActionStatusFilter(e.target.value as "" | FollowOnActionStatus)}
              >
                <option value="">{F.allStatuses}</option>
                {FOLLOW_ON_ACTION_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {F.statuses[status]}
                  </option>
                ))}
              </Select>
            </label>
          </div>

          {addingAction ? (
            <ActionForm
              initial={emptyActionForm}
              stages={stages}
              issues={issues}
              pending={pending}
              onCancel={() => setAddingAction(false)}
              onSubmit={createAction}
            />
          ) : null}

          {shownActions.length === 0 && !addingAction ? (
            <p className="mt-3 text-sm text-ink-muted">{F.empty}</p>
          ) : null}

          {shownActions.map((action) => (
            <div
              key={action.followOnActionId}
              data-testid="follow-on-action"
              className="mt-4 border-t border-line pt-4"
            >
              <div className="flex flex-wrap items-center gap-3">
                <h4 className="text-heading font-semibold tracking-tight text-ink">
                  {action.title}
                </h4>
                <span className="text-xs text-ink-muted">{F.statuses[action.status]}</span>
                <span className="text-xs text-ink-muted">{action.assignedOwner ?? F.noOwner}</span>
                <span className="text-xs text-ink-muted">
                  {dateValue(action.targetDate) || L.notSet}
                </span>
                {canEdit && editingActionId !== action.followOnActionId ? (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setEditingActionId(action.followOnActionId)}
                  >
                    {F.editAction}
                  </Button>
                ) : null}
                {canDelete ? (
                  <Button type="button" variant="ghost" onClick={() => setRemovingAction(action)}>
                    {F.deleteAction}
                  </Button>
                ) : null}
              </div>
              {editingActionId === action.followOnActionId ? (
                <ActionForm
                  initial={actionFormOf(action)}
                  rowVer={action.rowVer}
                  stages={stages}
                  issues={issues}
                  pending={pending}
                  onCancel={() => setEditingActionId(null)}
                  onSubmit={(form, rowVer) => saveAction(action, form, rowVer)}
                />
              ) : (
                <dl className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                  <div className="flex gap-2">
                    <dt className="text-ink-muted">{F.stage}</dt>
                    <dd className="text-ink">{action.stageName ?? F.noStage}</dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="text-ink-muted">{F.riskIssue}</dt>
                    <dd className="text-ink">{action.issueDescription ?? F.noRiskIssue}</dd>
                  </div>
                </dl>
              )}
            </div>
          ))}
        </section>

        <ConfirmDialog
          open={removingBenefit !== null}
          onOpenChange={(open) => (open ? null : setRemovingBenefit(null))}
          title={L.deleteBenefit}
          body={L.deleteBenefitConfirm}
          confirmLabel={actionsMessages.delete}
          pending={pending}
          onConfirm={() => removingBenefit && removeBenefit(removingBenefit)}
        />
        <ConfirmDialog
          open={removingAction !== null}
          onOpenChange={(open) => (open ? null : setRemovingAction(null))}
          title={F.deleteAction}
          body={F.deleteActionConfirm}
          confirmLabel={actionsMessages.delete}
          pending={pending}
          onConfirm={() => removingAction && removeAction(removingAction)}
        />
      </div>
    </>
  );
}
