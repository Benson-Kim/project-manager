"use client";

import { DeliverableMultiSelect } from "@/components/ui/form/deliverable-combobox";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { BinIcon } from "@/components/ui/action-icons";
import { Badge } from "@/components/ui/badge";
import { documentActions } from "@/components/ui/document-actions";
import { RowActions } from "@/components/ui/row-actions";
import { Card } from "@/components/ui/card";
import { SearchInput } from "@/components/ui/data-view/search-input";
import { PageHeader } from "@/components/ui/page-header";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Input, Select } from "@/components/ui/form/inputs";
import { type MultiSelectOption } from "@/components/ui/form/multi-select";
import { VisibilitySelect } from "@/components/ui/form/visibility-select";
import { useUnsavedChangesGuard } from "@/components/ui/form/use-unsaved-changes-guard";
import { notifySaved } from "@/lib/cross-window";
import { formatDate } from "@/lib/format";
import { dayInZone, resolveTimeZone } from "@/lib/local-time";
import {
  actions as actionsMessages,
  errors as errorsMessages,
  rowActions,
} from "@/lib/messages/common";
import { governance as governanceMessages } from "@/lib/messages/governance";
import { visibility as visibilityMessages } from "@/lib/messages/projects";
import type { VisibilityScope } from "@/lib/visibility";
import { PersonPicker } from "@/modules/people/components/person-picker";
import { deleteGovernanceReportAction, startGovernanceReportAction } from "../actions";
import { expandDocumentNumber } from "../domain/doc-number";
import { reportMatches } from "../domain/report-search";
import {
  RELEASE_STATES,
  type GovernanceReport,
  type ReleaseState,
  type ReportType,
} from "../schemas/report";
import { RAG_STATUSES, type RagStatus } from "../schemas/stage-tolerance";
import type { PickerOption } from "./picker-option";

const R = governanceMessages.reports;

const defaultToday = () => dayInZone(resolveTimeZone());

const emptyToNull = (value: string) => (value.trim() === "" ? null : value);

const toId = (value: string) => (value === "" ? null : Number(value));

interface StartFormState {
  reportType: ReportType;
  title: string;
  reportDate: string;
  periodStart: string;
  periodEnd: string;
  stageId: string;
  workPackages: MultiSelectOption[];
  riskIssueId: string;
  ownerName: string;
  ownerPersonId: string;
  clientName: string;
  /** "" takes the project's health. */
  overallRag: "" | RagStatus;
  visibilityScope: VisibilityScope;
}

/**
 * A new report starts as the type the link asked for when the project may issue it, else as a
 * highlight report where it may, else as the first type it may.
 */
const emptyStartForm = (
  types: readonly ReportType[],
  today: string,
  asked?: string,
): StartFormState => ({
  reportType: types.find((type) => type === asked) ?? (types.includes("HGR") ? "HGR" : types[0]!),
  title: "",
  reportDate: today,
  periodStart: "",
  periodEnd: "",
  stageId: "",
  workPackages: [],
  riskIssueId: "",
  ownerName: "",
  ownerPersonId: "",
  clientName: "",
  overallRag: "",
  visibilityScope: "Shared",
});

/**
 * Governance -> Governance reports. It lists what the project has issued and starts the next
 * one. Starting a report sends only its type and its scope: the server builds the first draft
 * from the registers, so nothing here decides what the document says it found.
 */
export function GovernanceReportsHub({
  projectId,
  reports: initialReports,
  reportTypes,
  stages,
  workPackages,
  registerEntries,
  documentNumberPattern,
  documentPrefix,
  projectToken,
  canCreate,
  canDelete,
  startOpen = false,
  startType,
  today: viewerToday,
}: {
  projectId: number;
  reports: GovernanceReport[];
  /** The documents this project may issue, as reportTypesFor gives them. */
  reportTypes: readonly ReportType[];
  stages: PickerOption[];
  workPackages: PickerOption[];
  registerEntries: PickerOption[];
  documentNumberPattern: string;
  documentPrefix: string;
  projectToken: string;
  canCreate: boolean;
  canDelete: boolean;
  /** Open the start form on arrival, as the health banner's "New status pack" asks. */
  startOpen?: boolean;
  /** The type the start form opens on, as the health banner's link names it. */
  startType?: string;
  /** Viewer's calendar day ("YYYY-MM-DD") from the server. */
  today?: string;
}) {
  const currentDay = viewerToday ?? defaultToday();
  const [reports, setReports] = useState(initialReports);
  const [fromServer, setFromServer] = useState(initialReports);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(startOpen && canCreate);
  const [form, setForm] = useState<StartFormState>(() =>
    emptyStartForm(reportTypes, currentDay, startType),
  );
  const [removing, setRemoving] = useState<GovernanceReport | null>(null);
  const [typeFilter, setTypeFilter] = useState<"" | ReportType>("");
  const [releaseFilter, setReleaseFilter] = useState<"" | ReleaseState>("");
  const [pending, start] = useTransition();
  const router = useRouter();

  if (fromServer !== initialReports) {
    setFromServer(initialReports);
    setReports(initialReports);
  }

  const set = <K extends keyof StartFormState>(key: K, value: StartFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const query = useSearchParams().get("q") ?? "";
  const shown = useMemo(
    () =>
      reports.filter(
        (row) =>
          (typeFilter === "" || row.reportType === typeFilter) &&
          (releaseFilter === "" || row.releaseState === releaseFilter) &&
          reportMatches(row, query),
      ),
    [reports, typeFilter, releaseFilter, query],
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
        setError(errorsMessages.INTERNAL);
      }
    });
  }

  useUnsavedChangesGuard(adding);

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
        workPackageIds: form.workPackages.map((option) => option.id),
        riskIssueId: toId(form.riskIssueId),
        ownerName: emptyToNull(form.ownerName),
        ownerPersonId: form.ownerPersonId,
        clientName: emptyToNull(form.clientName),
        overallRag: form.overallRag || undefined,
        visibilityScope: form.visibilityScope,
      });
      if (!result.ok) return setError(result.error.message);
      setReports((rows) => [result.data, ...rows]);
      setForm(emptyStartForm(reportTypes, currentDay));
      setAdding(false);
      notifySaved();
      router.refresh();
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
      notifySaved();
      router.refresh();
    });
  }

  const canStart = form.title.trim() !== "" && form.reportDate !== "";

  return (
    <div data-testid="governance-reports" className="flex flex-col gap-3">
      <PageHeader
        title={R.title}
        action={
          canCreate && !adding ? (
            <Button
              type="button"
              variant="secondary"
              data-testid="new-report"
              onClick={() => setAdding(true)}
            >
              {R.newReport}
            </Button>
          ) : null
        }
      />
      <ErrorSummary message={error} />

      {adding ? (
        <Card id="new-report" title={R.newReport}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={R.reportType} name="reportType">
              <Select
                value={form.reportType}
                onChange={(e) => set("reportType", e.target.value as ReportType)}
              >
                {reportTypes.map((type) => (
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
            <div className="grid grid-cols-2 gap-3">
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
            </div>
            {form.reportType === "PSR" ? null : (
              <>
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
                <Field label={R.registerEntry} name="riskIssueId">
                  <Select
                    value={form.riskIssueId}
                    onChange={(e) => set("riskIssueId", e.target.value)}
                  >
                    <option value="">{R.noRegisterEntry}</option>
                    {registerEntries.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <div className="sm:col-span-2">
                  <Field label={R.workPackages} name="workPackageIds[]">
                    <DeliverableMultiSelect
                      projectId={projectId}
                      options={workPackages}
                      selected={form.workPackages}
                      disabled={false}
                      inputName="workPackageIds[]"
                      removeLabel={R.removeWorkPackage}
                      emptyPlaceholder=""
                      onAdd={(option) => set("workPackages", [...form.workPackages, option])}
                      onRemove={(id) =>
                        set(
                          "workPackages",
                          form.workPackages.filter((option) => option.id !== id),
                        )
                      }
                    />
                  </Field>
                </div>
              </>
            )}
            <Field label={R.owner} name="ownerName">
              <PersonPicker
                personIdName="ownerPersonId"
                textName="ownerName"
                defaultText={form.ownerName}
                keepName
                onValue={(name, personId) => {
                  set("ownerName", name);
                  set("ownerPersonId", personId);
                }}
              />
            </Field>
            <Field label={R.client} name="clientName">
              <Input
                value={form.clientName}
                maxLength={255}
                onChange={(e) => set("clientName", e.target.value)}
              />
            </Field>
            <Field label={R.overallRag} name="overallRag">
              <Select
                value={form.overallRag}
                onChange={(e) => set("overallRag", e.target.value as StartFormState["overallRag"])}
              >
                <option value="">{R.overallFromHealth}</option>
                {RAG_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {governanceMessages.rag[status]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={visibilityMessages.label} name="visibilityScope">
              <VisibilitySelect
                value={form.visibilityScope}
                onChange={(value) => set("visibilityScope", value)}
                testId="new-report-visibility"
              />
            </Field>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <p className="text-xs text-ink-muted">
              {R.documentNumber}{" "}
              <span className="ml-1 rounded-full bg-surface-sunken px-1.5 font-medium text-ink tabular-nums">
                {numberPreview}
              </span>
            </p>
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={() => setAdding(false)}>
                {actionsMessages.cancel}
              </Button>
              <Button type="button" pending={pending} disabled={!canStart} onClick={startReport}>
                {R.startReport}
              </Button>
            </div>
          </div>
        </Card>
      ) : null}

      <Card
        id="governance-reports-list"
        title={
          <>
            {R.list}
            <span className="ml-1.5 rounded-full bg-surface-sunken px-1.5 text-xs font-medium text-ink-muted tabular-nums">
              {shown.length}
            </span>
          </>
        }
        flush
        action={
          <>
            <SearchInput testId="report-search" placeholder={R.searchReports} />
            <label>
              <span className="sr-only">{R.reportType}</span>
              <Select
                data-testid="report-type-filter"
                className="w-auto"
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as "" | ReportType)}
              >
                <option value="">{R.allTypes}</option>
                {reportTypes.map((type) => (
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
          </>
        }
      >
        {shown.length === 0 ? (
          <p className="px-4 py-3 text-xs text-ink-muted">
            {reports.length === 0 ? R.empty : R.noMatches}
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {shown.map((report) => {
              const final = report.releaseState === "Final";
              const href = `/projects/${projectId}/governance/reports/${report.reportId}`;
              const api = `/api/projects/${projectId}/governance/reports/${report.reportId}`;
              return (
                <li
                  key={report.reportId}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 sm:flex-nowrap"
                >
                  <Link
                    href={href}
                    className="min-w-full flex-1 truncate text-sm leading-6 text-ink hover:text-accent sm:min-w-32"
                    title={report.title}
                  >
                    {report.title}
                  </Link>
                  <span className="w-20 shrink-0">
                    <Badge
                      value={`${final ? R.final : R.draft} ${report.versionLabel}`}
                      tone={final ? "green" : "gray"}
                    />
                  </span>
                  <span className="w-20 shrink-0 text-xs text-ink-muted tabular-nums">
                    {report.reportDate ? formatDate(report.reportDate) : ""}
                  </span>
                  <div className="flex min-w-mini basis-48 shrink-9999 max-sm:grow">
                    <RowActions
                      look="row"
                      testId={`report-${report.reportId}-download`}
                      moreLabel={rowActions.more(report.title)}
                      actions={[
                        ...documentActions({
                          title: report.title,
                          testId: `report-${report.reportId}-download`,
                          word: `${api}/docx`,
                          pdf: `${api}/pdf`,
                          print: `${href}/print`,
                        }),
                        {
                          id: "delete",
                          label: actionsMessages.delete,
                          name: `${R.deleteReport}: ${report.title}`,
                          icon: <BinIcon />,
                          iconOnly: true,
                          tone: "danger",
                          hidden: !canDelete || final,
                          run: () => setRemoving(report),
                        },
                      ]}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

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
