"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { PrintLink } from "@/components/ui/print-link";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Input, Select } from "@/components/ui/form/inputs";
import { formatDate } from "@/lib/format";
import { messages } from "@/lib/messages";
import { deleteGovernanceReportAction, startGovernanceReportAction } from "../actions";
import { expandDocumentNumber } from "../domain/doc-number";
import {
  REPORT_TYPES,
  RELEASE_STATES,
  type GovernanceReport,
  type ReleaseState,
  type ReportType,
} from "../schemas/report";
import type { PickerOption } from "./picker-option";

const R = messages.governance.reports;

const today = () => formatDate(new Date());

const emptyToNull = (value: string) => (value.trim() === "" ? null : value);

const toId = (value: string) => (value === "" ? null : Number(value));

interface StartFormState {
  reportType: ReportType;
  title: string;
  reportDate: string;
  periodStart: string;
  periodEnd: string;
  stageId: string;
  workPackageDeliverableId: string;
  riskIssueId: string;
  ownerName: string;
  clientName: string;
}

const emptyStartForm = (): StartFormState => ({
  reportType: "HGR",
  title: "",
  reportDate: today(),
  periodStart: "",
  periodEnd: "",
  stageId: "",
  workPackageDeliverableId: "",
  riskIssueId: "",
  ownerName: "",
  clientName: "",
});

/**
 * Governance -> Governance reports. It lists what the project has issued and starts the next
 * one. Starting a report sends only its type and its scope: the server builds the first draft
 * from the registers, so nothing here decides what the document says it found.
 */
export function GovernanceReportsHub({
  projectId,
  reports: initialReports,
  stages,
  workPackages,
  registerEntries,
  documentNumberPattern,
  documentPrefix,
  projectToken,
  canCreate,
  canDelete,
}: {
  projectId: number;
  reports: GovernanceReport[];
  stages: PickerOption[];
  workPackages: PickerOption[];
  registerEntries: PickerOption[];
  documentNumberPattern: string;
  documentPrefix: string;
  projectToken: string;
  canCreate: boolean;
  canDelete: boolean;
}) {
  const [reports, setReports] = useState(initialReports);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState<StartFormState>(emptyStartForm);
  const [removing, setRemoving] = useState<GovernanceReport | null>(null);
  const [typeFilter, setTypeFilter] = useState<"" | ReportType>("");
  const [releaseFilter, setReleaseFilter] = useState<"" | ReleaseState>("");
  const [pending, start] = useTransition();

  const set = <K extends keyof StartFormState>(key: K, value: StartFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const shown = useMemo(
    () =>
      reports.filter(
        (row) =>
          (typeFilter === "" || row.reportType === typeFilter) &&
          (releaseFilter === "" || row.releaseState === releaseFilter),
      ),
    [reports, typeFilter, releaseFilter],
  );

  const numberPreview = useMemo(
    () =>
      expandDocumentNumber(documentNumberPattern, {
        prefix: documentPrefix,
        project: projectToken,
        code: form.reportType,
        seq: reports.filter((row) => row.reportType === form.reportType).length + 1,
      }),
    [documentNumberPattern, documentPrefix, projectToken, form.reportType, reports],
  );

  function run(work: () => Promise<void>) {
    setError(null);
    start(async () => {
      try {
        await work();
      } catch {
        setError(messages.errors.INTERNAL);
      }
    });
  }

  function startReport() {
    run(async () => {
      const result = await startGovernanceReportAction({
        projectId,
        reportType: form.reportType,
        title: form.title,
        reportDate: form.reportDate,
        periodStart: emptyToNull(form.periodStart),
        periodEnd: emptyToNull(form.periodEnd),
        stageId: toId(form.stageId),
        workPackageDeliverableId: toId(form.workPackageDeliverableId),
        riskIssueId: toId(form.riskIssueId),
        ownerName: emptyToNull(form.ownerName),
        clientName: emptyToNull(form.clientName),
      });
      if (!result.ok) return setError(result.error.message);
      setReports((rows) => [result.data, ...rows]);
      setForm(emptyStartForm());
      setAdding(false);
    });
  }

  function removeReport(report: GovernanceReport) {
    run(async () => {
      const result = await deleteGovernanceReportAction({
        reportId: report.reportId,
        rowVer: report.rowVer,
      });
      if (!result.ok) return setError(result.error.message);
      setReports((rows) => rows.filter((row) => row.reportId !== report.reportId));
      setRemoving(null);
    });
  }

  return (
    <div data-testid="governance-reports" className="flex flex-col gap-4">
      <p className="text-sm text-ink-muted">{R.intro}</p>
      <ErrorSummary message={error} />

      <div className="flex flex-wrap items-center gap-3">
        <label>
          <span className="sr-only">{R.reportType}</span>
          <Select
            data-testid="report-type-filter"
            className="w-auto"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as "" | ReportType)}
          >
            <option value="">{R.allTypes}</option>
            {REPORT_TYPES.map((type) => (
              <option key={type} value={type}>
                {R.types[type]}
              </option>
            ))}
          </Select>
        </label>
        <label>
          <span className="sr-only">{R.release}</span>
          <Select
            data-testid="report-release-filter"
            className="w-auto"
            value={releaseFilter}
            onChange={(e) => setReleaseFilter(e.target.value as "" | ReleaseState)}
          >
            <option value="">{R.allReleases}</option>
            {RELEASE_STATES.map((state) => (
              <option key={state} value={state}>
                {state === "Draft" ? R.draft : R.final}
              </option>
            ))}
          </Select>
        </label>
        {canCreate && !adding ? (
          <Button type="button" onClick={() => setAdding(true)}>
            {R.newReport}
          </Button>
        ) : null}
      </div>

      {adding ? (
        <section className="rounded-lg border border-line p-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={R.reportType} name="reportType">
              <Select
                value={form.reportType}
                onChange={(e) => set("reportType", e.target.value as ReportType)}
              >
                {REPORT_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {R.types[type]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={R.reportTitle} name="title">
              <Input
                value={form.title}
                maxLength={255}
                onChange={(e) => set("title", e.target.value)}
              />
            </Field>
            <Field label={R.reportDate} name="reportDate">
              <Input
                type="date"
                value={form.reportDate}
                onChange={(e) => set("reportDate", e.target.value)}
              />
            </Field>
            <Field label={R.periodStart} name="periodStart">
              <Input
                type="date"
                value={form.periodStart}
                onChange={(e) => set("periodStart", e.target.value)}
              />
            </Field>
            <Field label={R.periodEnd} name="periodEnd">
              <Input
                type="date"
                value={form.periodEnd}
                onChange={(e) => set("periodEnd", e.target.value)}
              />
            </Field>
            <Field label={R.stage} name="stageId">
              <Select value={form.stageId} onChange={(e) => set("stageId", e.target.value)}>
                <option value="">{R.noStage}</option>
                {stages.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={R.workPackage} name="workPackageDeliverableId">
              <Select
                value={form.workPackageDeliverableId}
                onChange={(e) => set("workPackageDeliverableId", e.target.value)}
              >
                <option value="">{R.noWorkPackage}</option>
                {workPackages.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={R.registerEntry} name="riskIssueId">
              <Select value={form.riskIssueId} onChange={(e) => set("riskIssueId", e.target.value)}>
                <option value="">{R.noRegisterEntry}</option>
                {registerEntries.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={R.owner} name="ownerName">
              <Input
                value={form.ownerName}
                maxLength={255}
                onChange={(e) => set("ownerName", e.target.value)}
              />
            </Field>
            <Field label={R.client} name="clientName">
              <Input
                value={form.clientName}
                maxLength={255}
                onChange={(e) => set("clientName", e.target.value)}
              />
            </Field>
          </div>
          <p className="mt-3 text-sm text-ink-muted">
            {R.documentNumberPreview}: {numberPreview}
          </p>
          <div className="mt-4 flex gap-2">
            <Button type="button" disabled={pending} onClick={startReport}>
              {R.newReport}
            </Button>
            <Button type="button" variant="secondary" onClick={() => setAdding(false)}>
              {messages.actions.cancel}
            </Button>
          </div>
        </section>
      ) : null}

      {shown.length === 0 ? (
        <p className="text-sm text-ink-muted">{R.empty}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {shown.map((report) => (
            <li key={report.reportId} className="rounded-lg border border-line p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-base font-semibold">{report.title}</h3>
                <span className="text-sm text-ink-muted">
                  {R.types[report.reportType]} · {report.documentNumber} ·{" "}
                  {report.releaseState === "Draft" ? R.draft : R.final} {report.versionLabel}
                </span>
              </div>
              <p className="mt-1 text-sm text-ink-muted">
                {R.reportDate}: {report.reportDate ?? R.notSet} · {R.author}: {report.authorName}
              </p>
              <div className="mt-3 flex flex-wrap gap-3 text-sm">
                <Link
                  className="font-medium text-accent"
                  href={`/projects/${projectId}/governance/reports/${report.reportId}`}
                >
                  {R.open}
                </Link>
                <a
                  className="font-medium text-accent"
                  href={`/api/projects/${projectId}/governance/reports/${report.reportId}/docx`}
                >
                  {R.downloadWord}
                </a>
                <a
                  className="font-medium text-accent"
                  href={`/api/projects/${projectId}/governance/reports/${report.reportId}/pdf`}
                >
                  {R.downloadPdf}
                </a>
                <PrintLink
                  href={`/projects/${projectId}/governance/reports/${report.reportId}/print`}
                  label={R.printView}
                />
                {canDelete && report.releaseState === "Draft" ? (
                  <button
                    type="button"
                    className="font-medium text-danger"
                    onClick={() => setRemoving(report)}
                  >
                    {R.deleteReport}
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title={R.deleteReport}
        body={R.deleteReportConfirm}
        confirmLabel={R.deleteReport}
        pending={pending}
        onConfirm={() => {
          if (removing) removeReport(removing);
        }}
      />
    </div>
  );
}
