"use client";

import { PageHeader } from "@/components/ui/page-header";
import { Toolbar } from "@/components/ui/toolbar";
import { listEmptyState } from "@/components/ui/states";
import { DeliverableCombobox } from "@/components/ui/form/deliverable-combobox";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Input, Select, Textarea } from "@/components/ui/form/inputs";
import Link from "next/link";
import { useUnsavedChangesGuard } from "@/components/ui/form/use-unsaved-changes-guard";
import { notifySaved } from "@/lib/cross-window";
import { formatDate } from "@/lib/format";
import { actions as actionsMessages, errors as errorsMessages } from "@/lib/messages/common";
import { governance as governanceMessages } from "@/lib/messages/governance";
import { useEditRowVer } from "@/lib/use-edit-row-version";
import {
  approveQualityRecordAction,
  createQualityRecordAction,
  deleteQualityRecordAction,
  updateQualityRecordAction,
} from "../actions";
import {
  QUALITY_METHOD_MAX,
  QUALITY_RESULTS,
  type QualityRecord,
  type QualityResult,
  type ReviewOfProductsRow,
} from "../schemas/quality-benefits";
import type { ProductStatus } from "../schemas/product-description";
import type { PickerOption } from "./picker-option";
import { StakeholderField } from "./stakeholder-field";

const L = governanceMessages.quality;
const P = governanceMessages.products;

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
// The quality check's own form
// ---------------------------------------------------------------------------

interface QualityFormState {
  keyDeliverableId: string;
  stageId: string;
  qualityMethod: string;
  qualityCriteria: string;
  plannedDate: string;
  completedDate: string;
  reviewerStakeholderId: string;
  result: QualityResult;
  offSpecIssueId: string;
  evidenceAttachmentId: number | null;
}

const emptyQualityForm = (deliverables: PickerOption[]): QualityFormState => ({
  keyDeliverableId: idValue(deliverables[0]?.id ?? null),
  stageId: "",
  qualityMethod: "",
  qualityCriteria: "",
  plannedDate: "",
  completedDate: "",
  reviewerStakeholderId: "",
  result: "Planned",
  offSpecIssueId: "",
  evidenceAttachmentId: null,
});

const qualityFormOf = (record: QualityRecord): QualityFormState => ({
  keyDeliverableId: String(record.keyDeliverableId),
  stageId: idValue(record.stageId),
  qualityMethod: record.qualityMethod,
  qualityCriteria: record.qualityCriteria ?? "",
  plannedDate: dateValue(record.plannedDate),
  completedDate: dateValue(record.completedDate),
  reviewerStakeholderId: idValue(record.reviewerStakeholderId),
  result: record.result,
  offSpecIssueId: idValue(record.offSpecIssueId),
  evidenceAttachmentId: record.evidenceAttachmentId,
});

function QualityForm({
  projectId,
  initial,
  rowVer = 0,
  deliverables,
  stages,
  stakeholders,
  issues,
  pending,
  onCancel,
  onSubmit,
}: {
  projectId: number;
  initial: QualityFormState;
  rowVer?: number;
  deliverables: PickerOption[];
  stages: PickerOption[];
  stakeholders: PickerOption[];
  issues: PickerOption[];
  pending: boolean;
  onCancel: () => void;
  onSubmit: (form: QualityFormState, rowVer: number) => void;
}) {
  const [form, setForm] = useState(initial);
  const openedVer = useEditRowVer(rowVer, initial);
  const set = <K extends keyof QualityFormState>(key: K, value: QualityFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  return (
    <div className="mt-4 grid gap-4 sm:grid-cols-2">
      <Field label={L.product} name="keyDeliverableId">
        <DeliverableCombobox
          projectId={projectId}
          name="keyDeliverableId"
          defaultValue={form.keyDeliverableId}
          options={deliverables.map((d) => ({ value: String(d.id), label: d.label }))}
          onSelect={(option) => set("keyDeliverableId", option?.value ?? "")}
        />
      </Field>
      <Field label={L.stage} name="stageId">
        <OptionSelect
          value={form.stageId}
          options={stages}
          emptyLabel={L.noStage}
          onChange={(value) => set("stageId", value)}
        />
      </Field>
      <Field label={L.method} name="qualityMethod">
        <Input
          value={form.qualityMethod}
          maxLength={QUALITY_METHOD_MAX}
          onChange={(e) => set("qualityMethod", e.target.value)}
        />
      </Field>
      <Field label={L.result} name="result">
        <Select
          value={form.result}
          onChange={(e) => set("result", e.target.value as QualityResult)}
        >
          {QUALITY_RESULTS.map((result) => (
            <option key={result} value={result}>
              {L.results[result]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={L.plannedDate} name="plannedDate">
        <Input
          type="date"
          value={form.plannedDate}
          onChange={(e) => set("plannedDate", e.target.value)}
        />
      </Field>
      <Field label={L.completedDate} name="completedDate">
        <Input
          type="date"
          value={form.completedDate}
          onChange={(e) => set("completedDate", e.target.value)}
        />
      </Field>
      <Field label={L.reviewer} name="reviewerStakeholderId">
        <StakeholderField
          name="reviewerStakeholderId"
          projectId={projectId}
          value={form.reviewerStakeholderId}
          options={stakeholders}
          emptyLabel={L.noReviewer}
          onChange={(value) => set("reviewerStakeholderId", value)}
        />
      </Field>
      <Field label={L.offSpecIssue} name="offSpecIssueId">
        <OptionSelect
          value={form.offSpecIssueId}
          options={issues}
          emptyLabel={L.noOffSpecIssue}
          onChange={(value) => set("offSpecIssueId", value)}
        />
      </Field>
      <div className="sm:col-span-2">
        <Field label={L.criteria} name="qualityCriteria">
          <Textarea
            value={form.qualityCriteria}
            rows={3}
            onChange={(e) => set("qualityCriteria", e.target.value)}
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
// The approval, which is its own write
// ---------------------------------------------------------------------------

interface ApprovalFormState {
  approverStakeholderId: string;
  approvalDate: string;
  approvalNotes: string;
  result: QualityResult;
}

const approvalFormOf = (record: QualityRecord): ApprovalFormState => ({
  approverStakeholderId: idValue(record.approverStakeholderId),
  approvalDate: dateValue(record.approvalDate),
  approvalNotes: record.approvalNotes ?? "",
  result: record.result,
});

function ApprovalForm({
  projectId,
  initial,
  rowVer = 0,
  stakeholders,
  pending,
  onCancel,
  onSubmit,
}: {
  projectId: number;
  initial: ApprovalFormState;
  rowVer?: number;
  stakeholders: PickerOption[];
  pending: boolean;
  onCancel: () => void;
  onSubmit: (form: ApprovalFormState, rowVer: number) => void;
}) {
  const [form, setForm] = useState(initial);
  const openedVer = useEditRowVer(rowVer, initial);
  const set = <K extends keyof ApprovalFormState>(key: K, value: ApprovalFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  return (
    <div className="mt-4 grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
      <Field label={L.approver} name="approverStakeholderId">
        <StakeholderField
          name="approverStakeholderId"
          projectId={projectId}
          value={form.approverStakeholderId}
          options={stakeholders}
          emptyLabel={L.noApprover}
          onChange={(value) => set("approverStakeholderId", value)}
        />
      </Field>
      <Field label={L.approval.date} name="approvalDate">
        <Input
          type="date"
          value={form.approvalDate}
          onChange={(e) => set("approvalDate", e.target.value)}
        />
      </Field>
      <div className="sm:col-span-2">
        <Field label={L.approval.notes} name="approvalNotes">
          <Textarea
            value={form.approvalNotes}
            rows={2}
            onChange={(e) => set("approvalNotes", e.target.value)}
          />
        </Field>
      </div>
      <p className="text-sm text-ink-muted sm:col-span-2">{L.approval.help}</p>
      <div className="flex items-center gap-3 sm:col-span-2">
        <Button type="button" pending={pending} onClick={() => onSubmit(form, openedVer)}>
          {L.approval.record}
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
 * The quality register and the Review of Products roll-up beneath it. A check records what was
 * planned against a product and what the review found; the approval is recorded on its own, so
 * that an edit to the check never silently grants or withdraws the board's sign-off.
 *
 * The roll-up is the server's count at the time the page loaded: it is a report of the register,
 * not a second copy of it, so it is not recomputed here as rows change.
 */
export function QualityRegisterView({
  projectId,
  records: initialRecords,
  descriptions = {},
  review,
  deliverables,
  stages,
  stakeholders,
  issues,
  canCreate,
  canEdit,
  canDelete,
}: {
  projectId: number;
  records: QualityRecord[];
  /** Each described product's status in the product register, by product. */
  descriptions?: Record<number, ProductStatus>;
  review: ReviewOfProductsRow[];
  deliverables: PickerOption[];
  stages: PickerOption[];
  stakeholders: PickerOption[];
  issues: PickerOption[];
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const [records, setRecords] = useState(initialRecords);
  const [fromServer, setFromServer] = useState(initialRecords);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [approvingId, setApprovingId] = useState<number | null>(null);
  const [removing, setRemoving] = useState<QualityRecord | null>(null);
  const [resultFilter, setResultFilter] = useState<"" | QualityResult>("");
  const [pending, start] = useTransition();
  const router = useRouter();

  if (fromServer !== initialRecords) {
    setFromServer(initialRecords);
    setRecords(initialRecords);
  }

  useUnsavedChangesGuard(adding || editingId !== null || approvingId !== null);

  const shown = useMemo(
    () => (resultFilter === "" ? records : records.filter((row) => row.result === resultFilter)),
    [records, resultFilter],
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

  const qualityInput = (form: QualityFormState) => ({
    keyDeliverableId: Number(form.keyDeliverableId),
    stageId: toId(form.stageId),
    qualityMethod: form.qualityMethod,
    qualityCriteria: form.qualityCriteria,
    plannedDate: toDate(form.plannedDate),
    completedDate: toDate(form.completedDate),
    reviewerStakeholderId: toId(form.reviewerStakeholderId),
    result: form.result,
    offSpecIssueId: toId(form.offSpecIssueId),
    evidenceAttachmentId: form.evidenceAttachmentId,
  });

  const replace = (saved: QualityRecord) =>
    setRecords((rows) =>
      rows.map((row) => (row.qualityRecordId === saved.qualityRecordId ? saved : row)),
    );

  useUnsavedChangesGuard(adding || editingId !== null || approvingId !== null);

  function createRecord(form: QualityFormState) {
    run(async () => {
      const result = await createQualityRecordAction({ projectId, ...qualityInput(form) });
      if (!result.ok) return setError(result.error.message);
      setRecords((rows) => [...rows, result.data]);
      setAdding(false);
      notifySaved();
      router.refresh();
    });
  }

  function saveRecord(record: QualityRecord, form: QualityFormState, rowVer: number) {
    run(async () => {
      const result = await updateQualityRecordAction({
        qualityRecordId: record.qualityRecordId,
        rowVer,
        ...qualityInput(form),
      });
      if (!result.ok) return setError(result.error.message);
      replace(result.data);
      setEditingId(null);
      notifySaved();
      router.refresh();
    });
  }

  function approve(record: QualityRecord, form: ApprovalFormState, rowVer: number) {
    run(async () => {
      const result = await approveQualityRecordAction({
        qualityRecordId: record.qualityRecordId,
        rowVer,
        approverStakeholderId: toId(form.approverStakeholderId),
        approvalDate: toDate(form.approvalDate),
        approvalNotes: form.approvalNotes,
        result: form.result,
      });
      if (!result.ok) return setError(result.error.message);
      replace(result.data);
      setApprovingId(null);
      notifySaved();
      router.refresh();
    });
  }

  function removeRecord(record: QualityRecord) {
    run(async () => {
      const result = await deleteQualityRecordAction({
        qualityRecordId: record.qualityRecordId,
        rowVer: record.rowVer,
      });
      if (!result.ok) return setError(result.error.message);
      setRecords((rows) => rows.filter((row) => row.qualityRecordId !== record.qualityRecordId));
      setRemoving(null);
      notifySaved();
      router.refresh();
    });
  }

  return (
    <>
      <PageHeader
        title={L.title}
        action={
          canCreate && !adding ? (
            <Button type="button" variant="secondary" onClick={() => setAdding(true)}>
              {L.newRecord}
            </Button>
          ) : undefined
        }
      />
      <div data-testid="quality-register" className="flex flex-col gap-3">
        <p className="text-sm text-ink-muted">{L.intro}</p>
        <ErrorSummary message={error} />

        <Toolbar>
          <label>
            <span className="sr-only">{L.filterResult}</span>
            <Select
              data-testid="quality-result-filter"
              className="w-auto"
              value={resultFilter}
              onChange={(e) => setResultFilter(e.target.value as "" | QualityResult)}
            >
              <option value="">{L.allResults}</option>
              {QUALITY_RESULTS.map((result) => (
                <option key={result} value={result}>
                  {L.results[result]}
                </option>
              ))}
            </Select>
          </label>
        </Toolbar>

        {adding ? (
          <section className="rounded-xl border border-line bg-surface p-pad shadow-sm">
            <h3 className="text-heading font-semibold tracking-tight text-ink">{L.newRecord}</h3>
            <QualityForm
              projectId={projectId}
              initial={emptyQualityForm(deliverables)}
              deliverables={deliverables}
              stages={stages}
              stakeholders={stakeholders}
              issues={issues}
              pending={pending}
              onCancel={() => setAdding(false)}
              onSubmit={createRecord}
            />
          </section>
        ) : null}

        {shown.length === 0 && !adding ? listEmptyState(resultFilter !== "", L.empty) : null}

        {shown.map((record) => (
          <section
            key={record.qualityRecordId}
            data-testid="quality-record"
            className="rounded-xl border border-line bg-surface p-pad shadow-sm"
          >
            <div className="flex flex-wrap items-center gap-3">
              <h3 className="text-heading font-semibold tracking-tight text-ink">
                {record.productName ?? L.product}
              </h3>
              <span className="text-xs text-ink-muted">{record.qualityMethod}</span>
              <span className="text-xs text-ink-muted">{L.results[record.result]}</span>
              <span className="text-xs text-ink-muted">{record.stageName ?? L.noStage}</span>
              <Link
                href={`/projects/${projectId}/governance/products`}
                data-testid="quality-product-description"
                className="text-xs text-ink-muted underline-offset-2 hover:underline"
              >
                {`${P.descriptionStatus}: ${
                  descriptions[record.keyDeliverableId]
                    ? P.statuses[descriptions[record.keyDeliverableId]!]
                    : P.notDescribed
                }`}
              </Link>
              {canEdit && editingId !== record.qualityRecordId ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setEditingId(record.qualityRecordId)}
                >
                  {L.editRecord}
                </Button>
              ) : null}
              {canEdit && approvingId !== record.qualityRecordId ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setApprovingId(record.qualityRecordId)}
                >
                  {L.approval.record}
                </Button>
              ) : null}
              {canDelete ? (
                <Button type="button" variant="ghost" onClick={() => setRemoving(record)}>
                  {L.deleteRecord}
                </Button>
              ) : null}
            </div>

            {editingId === record.qualityRecordId ? (
              <QualityForm
                projectId={projectId}
                initial={qualityFormOf(record)}
                rowVer={record.rowVer}
                deliverables={deliverables}
                stages={stages}
                stakeholders={stakeholders}
                issues={issues}
                pending={pending}
                onCancel={() => setEditingId(null)}
                onSubmit={(form, rowVer) => saveRecord(record, form, rowVer)}
              />
            ) : (
              <dl className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                <div className="flex gap-2">
                  <dt className="text-ink-muted">{L.plannedDate}</dt>
                  <dd className="text-ink">{dateValue(record.plannedDate) || L.notSet}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-ink-muted">{L.completedDate}</dt>
                  <dd className="text-ink">{dateValue(record.completedDate) || L.notSet}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-ink-muted">{L.reviewer}</dt>
                  <dd className="text-ink">{record.reviewerName ?? L.noReviewer}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-ink-muted">{L.approver}</dt>
                  <dd className="text-ink">{record.approverName ?? L.noApprover}</dd>
                </div>
              </dl>
            )}

            {approvingId === record.qualityRecordId ? (
              <ApprovalForm
                projectId={projectId}
                initial={approvalFormOf(record)}
                rowVer={record.rowVer}
                stakeholders={stakeholders}
                pending={pending}
                onCancel={() => setApprovingId(null)}
                onSubmit={(form, rowVer) => approve(record, form, rowVer)}
              />
            ) : null}
          </section>
        ))}

        <section className="rounded-xl border border-line bg-surface p-pad shadow-sm">
          <h3 className="text-heading font-semibold tracking-tight text-ink">{L.review.title}</h3>
          <p className="mt-1 text-sm text-ink-muted">{L.review.intro}</p>
          {review.length === 0 ? (
            <p className="mt-3 text-sm text-ink-muted">{L.review.empty}</p>
          ) : (
            <table className="mt-3 w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-ink-muted uppercase">
                  <th scope="col" className="py-1 pr-4 font-semibold">
                    {L.review.product}
                  </th>
                  <th scope="col" className="py-1 pr-4 font-semibold">
                    {L.review.planned}
                  </th>
                  <th scope="col" className="py-1 pr-4 font-semibold">
                    {L.review.completed}
                  </th>
                  <th scope="col" className="py-1 pr-4 font-semibold">
                    {L.review.approvals}
                  </th>
                  <th scope="col" className="py-1 font-semibold">
                    {L.review.offSpecifications}
                  </th>
                </tr>
              </thead>
              <tbody>
                {review.map((row) => (
                  <tr key={row.keyDeliverableId} className="border-t border-line">
                    <td className="py-1 pr-4 text-ink">{row.productName ?? L.review.product}</td>
                    <td className="py-1 pr-4 text-ink">{row.planned}</td>
                    <td className="py-1 pr-4 text-ink">{row.completed}</td>
                    <td className="py-1 pr-4 text-ink">{row.approvals}</td>
                    <td className="py-1 text-ink">{row.offSpecifications}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <ConfirmDialog
          open={removing !== null}
          onOpenChange={(open) => (open ? null : setRemoving(null))}
          title={L.deleteRecord}
          body={L.deleteRecordConfirm}
          confirmLabel={actionsMessages.delete}
          pending={pending}
          onConfirm={() => removing && removeRecord(removing)}
        />
      </div>
    </>
  );
}
