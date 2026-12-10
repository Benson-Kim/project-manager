"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { PrintLink } from "@/components/ui/print-link";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Input, Select, Switch, Textarea } from "@/components/ui/form/inputs";
import { messages } from "@/lib/messages";
import {
  finalizeGovernanceReportAction,
  setReportApprovalsAction,
  setReportDistributionAction,
  updateGovernanceReportAction,
} from "../actions";
import { unmetCriteria } from "../domain/quality-criteria";
import {
  APPROVAL_STATUSES,
  type ApprovalStatus,
  type GovernanceReportDetail,
  type ReportApproval,
  type ReportBody,
  type ReportDistribution,
  type ReportRevision,
} from "../schemas/report";
import { ReportBlocksView } from "./report-blocks-view";
import type { DocumentBlock } from "../exports/report-document";

const R = messages.governance.reports;
const F = R.fields;

type FieldKey = keyof typeof F;

/** The keys of a body that are authored prose, in the order the document lays them out. */
const PROSE_BY_TYPE: Record<string, FieldKey[]> = {
  CKR: ["periodNote", "followUps", "qualityManagement", "lessonsIdentified", "toleranceStatus"],
  HGR: [
    "statusSummary",
    "correctiveActionsUndertaken",
    "correctiveActionsPlanned",
    "projectToleranceStatus",
    "stageToleranceStatus",
    "lessonsNote",
  ],
  ESR: [
    "managersReport",
    "projectObjectivesReview",
    "stageObjectivesReview",
    "teamPerformanceReview",
    "lessonsReport",
    "forecast",
    "phasedHandover",
  ],
  EPR: [
    "managersReport",
    "projectObjectivesReview",
    "teamPerformanceReview",
    "lessonsReport",
    "projectProductHandover",
  ],
  EXR: ["exceptionTitle", "cause", "consequences", "options", "recommendation", "lessons"],
  ISR: [
    "issueReference",
    "issueType",
    "raisedBy",
    "reportAuthor",
    "issueDescription",
    "impactAnalysis",
    "recommendation",
    "priority",
    "severity",
    "decision",
    "approvedBy",
  ],
  LER: ["executiveSummary", "overallReview", "reviewOfUsefulMeasures"],
  PID: [
    "projectDefinition",
    "businessCase",
    "projectApproach",
    "qualityApproach",
    "planSummary",
    "riskApproach",
    "changeApproach",
    "communicationApproach",
    "tailoring",
  ],
};

const BUSINESS_CASE_KEYS: FieldKey[] = [
  "benefitsAchieved",
  "residualBenefits",
  "expectedNetBenefits",
  "deviations",
  "aggregatedRiskExposure",
];

interface ApprovalRow {
  approverUserId: string;
  name: string;
  title: string;
  signatureText: string;
  approvalStatus: ApprovalStatus;
  dateOfIssue: string;
}

interface RecipientRow {
  stakeholderId: string;
  name: string;
  title: string;
  dateOfIssue: string;
}

const emptyToNull = (value: string) => (value.trim() === "" ? null : value);
const toId = (value: string) => (value === "" ? null : Number(value));
const idValue = (value: number | null) => (value === null ? "" : String(value));

/**
 * The report editor. The prose is the author's and the tables are the registers': a table is
 * shown as it was gathered and is changed by changing the register it came from, which is what
 * keeps one fact in one place.
 *
 * Releasing as Final runs the quality criteria gate. The criteria are shown here as a checklist,
 * and until every one is ticked the release button says what is still missing rather than
 * failing on the server with a message nobody expected.
 */
export function GovernanceReportEditor({
  projectId,
  report: initialReport,
  revisions,
  approvals: initialApprovals,
  distribution: initialDistribution,
  preview,
  canEdit,
}: {
  projectId: number;
  report: GovernanceReportDetail;
  revisions: ReportRevision[];
  approvals: ReportApproval[];
  distribution: ReportDistribution[];
  preview: DocumentBlock[];
  canEdit: boolean;
}) {
  const [report, setReport] = useState(initialReport);
  const [body, setBody] = useState<ReportBody>(initialReport.body);
  const [title, setTitle] = useState(initialReport.title);
  const [reportDate, setReportDate] = useState(initialReport.reportDate ?? "");
  const [periodStart, setPeriodStart] = useState(initialReport.periodStart ?? "");
  const [periodEnd, setPeriodEnd] = useState(initialReport.periodEnd ?? "");
  const [ownerName, setOwnerName] = useState(initialReport.ownerName ?? "");
  const [clientName, setClientName] = useState(initialReport.clientName ?? "");
  const [documentLink, setDocumentLink] = useState(initialReport.documentLink ?? "");
  const [approvals, setApprovals] = useState<ApprovalRow[]>(
    initialApprovals.map((row) => ({
      approverUserId: idValue(row.approverUserId),
      name: row.name,
      title: row.title ?? "",
      signatureText: row.signatureText ?? "",
      approvalStatus: row.approvalStatus,
      dateOfIssue: row.dateOfIssue ?? "",
    })),
  );
  const [recipients, setRecipients] = useState<RecipientRow[]>(
    initialDistribution.map((row) => ({
      stakeholderId: idValue(row.stakeholderId),
      name: row.name,
      title: row.title ?? "",
      dateOfIssue: row.dateOfIssue ?? "",
    })),
  );
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();

  const isFinal = report.releaseState === "Final";
  const editable = canEdit && !isFinal;
  const outstanding = unmetCriteria(body.overview.qualityCriteria);

  function run(work: () => Promise<void>) {
    setError(null);
    setSaved(false);
    start(async () => {
      try {
        await work();
      } catch {
        setError(messages.errors.INTERNAL);
      }
    });
  }

  function setProse(key: string, value: string) {
    setBody((current) => ({ ...current, [key]: value }) as ReportBody);
  }

  function setBusinessCase(key: string, value: string) {
    setBody((current) => {
      if (current.reportType !== "ESR" && current.reportType !== "EPR") return current;
      return {
        ...current,
        businessCaseReview: { ...current.businessCaseReview, [key]: value },
      } as ReportBody;
    });
  }

  function setCriterion(index: number, met: boolean) {
    setBody(
      (current) =>
        ({
          ...current,
          overview: {
            ...current.overview,
            qualityCriteria: current.overview.qualityCriteria.map((criterion, i) =>
              i === index ? { ...criterion, met } : criterion,
            ),
          },
        }) as ReportBody,
    );
  }

  /** Writes what is on screen and hands back the saved report, or null if the save failed. */
  async function writeDraft() {
    const result = await updateGovernanceReportAction({
      reportId: report.reportId,
      rowVer: report.rowVer,
      title,
      reportDate,
      periodStart: emptyToNull(periodStart),
      periodEnd: emptyToNull(periodEnd),
      nextRevisionDate: report.nextRevisionDate,
      stageId: report.stageId,
      workPackageDeliverableId: report.workPackageDeliverableId,
      riskIssueId: report.riskIssueId,
      versionLabel: report.versionLabel,
      ownerName: emptyToNull(ownerName),
      clientName: emptyToNull(clientName),
      documentLink: emptyToNull(documentLink),
      body,
    });
    if (!result.ok) {
      setError(result.error.message);
      return null;
    }
    const written = { ...report, ...result.data, body, snapshot: report.snapshot };
    setReport(written);
    return written;
  }

  function saveDraft() {
    run(async () => {
      if ((await writeDraft()) !== null) setSaved(true);
    });
  }

  function release() {
    run(async () => {
      /**
       * Releasing freezes what the server holds, so whatever is on screen is written first. An
       * author who edits and goes straight to Finalize would otherwise see their latest wording
       * marked Final while the issued document still carried the previous one, with the editor
       * closed and no way left to save the difference.
       */
      const current = await writeDraft();
      if (current === null) return;
      const result = await finalizeGovernanceReportAction({
        reportId: current.reportId,
        rowVer: current.rowVer,
        versionLabel: null,
        summaryOfChanges: null,
      });
      if (!result.ok) return setError(result.error.message);
      setReport((latest) => ({ ...latest, ...result.data, body, snapshot: latest.snapshot }));
      setSaved(true);
    });
  }

  function saveApprovals() {
    run(async () => {
      const result = await setReportApprovalsAction({
        reportId: report.reportId,
        approvals: approvals.map((row) => ({
          approverUserId: toId(row.approverUserId),
          name: row.name,
          title: emptyToNull(row.title),
          signatureText: emptyToNull(row.signatureText),
          approvalStatus: row.approvalStatus,
          dateOfIssue: emptyToNull(row.dateOfIssue),
          versionLabel: report.versionLabel,
        })),
      });
      if (!result.ok) return setError(result.error.message);
      setSaved(true);
    });
  }

  function saveDistribution() {
    run(async () => {
      const result = await setReportDistributionAction({
        reportId: report.reportId,
        recipients: recipients.map((row) => ({
          stakeholderId: toId(row.stakeholderId),
          name: row.name,
          title: emptyToNull(row.title),
          dateOfIssue: emptyToNull(row.dateOfIssue),
          versionLabel: report.versionLabel,
        })),
      });
      if (!result.ok) return setError(result.error.message);
      setSaved(true);
    });
  }

  const prose = PROSE_BY_TYPE[report.reportType] ?? [];
  const bodyRecord = body as unknown as Record<string, unknown>;
  const businessCase =
    body.reportType === "ESR" || body.reportType === "EPR" ? body.businessCaseReview : null;

  return (
    <div data-testid="governance-report-editor" className="flex flex-col gap-6">
      <ErrorSummary message={error} />
      {isFinal ? <p className="text-sm text-ink-muted">{R.finalLocked}</p> : null}
      {saved ? <p className="text-sm text-ink-muted">{R.saved}</p> : null}

      <section className="grid gap-4 sm:grid-cols-2">
        <Field label={R.reportTitle} name="title">
          <Input
            value={title}
            maxLength={255}
            disabled={!editable}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <Field label={R.reportDate} name="reportDate">
          <Input
            type="date"
            value={reportDate}
            disabled={!editable}
            onChange={(e) => setReportDate(e.target.value)}
          />
        </Field>
        <Field label={R.periodStart} name="periodStart">
          <Input
            type="date"
            value={periodStart}
            disabled={!editable}
            onChange={(e) => setPeriodStart(e.target.value)}
          />
        </Field>
        <Field label={R.periodEnd} name="periodEnd">
          <Input
            type="date"
            value={periodEnd}
            disabled={!editable}
            onChange={(e) => setPeriodEnd(e.target.value)}
          />
        </Field>
        <Field label={R.owner} name="ownerName">
          <Input
            value={ownerName}
            maxLength={255}
            disabled={!editable}
            onChange={(e) => setOwnerName(e.target.value)}
          />
        </Field>
        <Field label={R.client} name="clientName">
          <Input
            value={clientName}
            maxLength={255}
            disabled={!editable}
            onChange={(e) => setClientName(e.target.value)}
          />
        </Field>
        <Field label={R.documentLink} name="documentLink">
          <Input
            value={documentLink}
            maxLength={500}
            disabled={!editable}
            onChange={(e) => setDocumentLink(e.target.value)}
          />
        </Field>
      </section>

      <section>
        <h2 className="text-base font-semibold">{R.gate}</h2>
        <p className="mt-1 text-sm text-ink-muted">{R.gateIntro}</p>
        <ul className="mt-3 flex flex-col gap-2">
          {body.overview.qualityCriteria.map((criterion, index) => (
            <li key={criterion.text}>
              <Switch
                label={criterion.text}
                checked={criterion.met}
                disabled={!editable}
                onChange={(e) => setCriterion(index, e.target.checked)}
              />
            </li>
          ))}
        </ul>
        <p className="mt-2 text-sm text-ink-muted">
          {outstanding.length === 0 ? R.gateReady : `${R.gateBlocked} ${outstanding.join("; ")}`}
        </p>
      </section>

      <section className="flex flex-col gap-4">
        {prose.map((key) => (
          <Field key={key} label={F[key]} name={key}>
            <Textarea
              value={String(bodyRecord[key] ?? "")}
              rows={4}
              disabled={!editable}
              onChange={(e) => setProse(key, e.target.value)}
            />
          </Field>
        ))}
        {businessCase !== null ? (
          <>
            <h2 className="text-base font-semibold">{R.businessCaseReview}</h2>
            {BUSINESS_CASE_KEYS.map((key) => (
              <Field key={key} label={F[key]} name={`businessCase.${key}`}>
                <Textarea
                  value={String((businessCase as Record<string, string>)[key] ?? "")}
                  rows={3}
                  disabled={!editable}
                  onChange={(e) => setBusinessCase(key, e.target.value)}
                />
              </Field>
            ))}
          </>
        ) : null}
      </section>

      {editable ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={pending} onClick={saveDraft}>
            {R.saveDraft}
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={pending || outstanding.length > 0}
            onClick={release}
          >
            {R.finalize}
          </Button>
        </div>
      ) : null}

      <section>
        <h2 className="text-base font-semibold">{R.approvals}</h2>
        {approvals.length === 0 ? (
          <p className="mt-1 text-sm text-ink-muted">{R.noApprovals}</p>
        ) : null}
        <ul className="mt-3 flex flex-col gap-3">
          {approvals.map((row, index) => (
            <li key={index} className="grid gap-3 sm:grid-cols-4">
              <Field label={R.approverName} name={`approval-name-${index}`}>
                <Input
                  value={row.name}
                  maxLength={255}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setApprovals((rows) =>
                      rows.map((r, i) => (i === index ? { ...r, name: e.target.value } : r)),
                    )
                  }
                />
              </Field>
              <Field label={R.approverTitle} name={`approval-title-${index}`}>
                <Input
                  value={row.title}
                  maxLength={255}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setApprovals((rows) =>
                      rows.map((r, i) => (i === index ? { ...r, title: e.target.value } : r)),
                    )
                  }
                />
              </Field>
              <Field label={R.approvalStatus} name={`approval-status-${index}`}>
                <Select
                  value={row.approvalStatus}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setApprovals((rows) =>
                      rows.map((r, i) =>
                        i === index
                          ? { ...r, approvalStatus: e.target.value as ApprovalStatus }
                          : r,
                      ),
                    )
                  }
                >
                  {APPROVAL_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {R.statuses[status]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={R.dateOfIssue} name={`approval-date-${index}`}>
                <Input
                  type="date"
                  value={row.dateOfIssue}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setApprovals((rows) =>
                      rows.map((r, i) => (i === index ? { ...r, dateOfIssue: e.target.value } : r)),
                    )
                  }
                />
              </Field>
            </li>
          ))}
        </ul>
        {canEdit ? (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                setApprovals((rows) => [
                  ...rows,
                  {
                    approverUserId: "",
                    name: "",
                    title: "",
                    signatureText: "",
                    approvalStatus: "Pending",
                    dateOfIssue: "",
                  },
                ])
              }
            >
              {R.addApprover}
            </Button>
            <Button type="button" disabled={pending} onClick={saveApprovals}>
              {R.saveApprovals}
            </Button>
          </div>
        ) : null}
      </section>

      <section>
        <h2 className="text-base font-semibold">{R.distribution}</h2>
        {recipients.length === 0 ? (
          <p className="mt-1 text-sm text-ink-muted">{R.noDistribution}</p>
        ) : null}
        <ul className="mt-3 flex flex-col gap-3">
          {recipients.map((row, index) => (
            <li key={index} className="grid gap-3 sm:grid-cols-3">
              <Field label={R.approverName} name={`recipient-name-${index}`}>
                <Input
                  value={row.name}
                  maxLength={255}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setRecipients((rows) =>
                      rows.map((r, i) => (i === index ? { ...r, name: e.target.value } : r)),
                    )
                  }
                />
              </Field>
              <Field label={R.approverTitle} name={`recipient-title-${index}`}>
                <Input
                  value={row.title}
                  maxLength={255}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setRecipients((rows) =>
                      rows.map((r, i) => (i === index ? { ...r, title: e.target.value } : r)),
                    )
                  }
                />
              </Field>
              <Field label={R.dateOfIssue} name={`recipient-date-${index}`}>
                <Input
                  type="date"
                  value={row.dateOfIssue}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setRecipients((rows) =>
                      rows.map((r, i) => (i === index ? { ...r, dateOfIssue: e.target.value } : r)),
                    )
                  }
                />
              </Field>
            </li>
          ))}
        </ul>
        {canEdit ? (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                setRecipients((rows) => [
                  ...rows,
                  { stakeholderId: "", name: "", title: "", dateOfIssue: "" },
                ])
              }
            >
              {R.addRecipient}
            </Button>
            <Button type="button" disabled={pending} onClick={saveDistribution}>
              {R.saveDistribution}
            </Button>
          </div>
        ) : null}
      </section>

      <section>
        <h2 className="text-base font-semibold">{R.revisions}</h2>
        <ul className="mt-2 flex flex-col gap-1 text-sm text-ink-muted">
          {revisions.map((revision) => (
            <li key={revision.revisionId}>
              {revision.versionLabel} · {revision.revisionDate ?? R.notSet} ·{" "}
              {revision.summaryOfChanges ?? R.notSet}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <div className="flex flex-wrap gap-3 text-sm">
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
        </div>
        <div className="mt-4 rounded-lg border border-line p-4">
          <ReportBlocksView blocks={preview} />
        </div>
      </section>
    </div>
  );
}
