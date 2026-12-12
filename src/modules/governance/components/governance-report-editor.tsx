"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DownloadMenu } from "@/components/ui/download-menu";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { useUnsavedChangesGuard } from "@/components/ui/form/use-unsaved-changes-guard";
import { BinIcon, EditIcon } from "@/components/ui/action-icons";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { SaveButton } from "@/components/ui/save-button";
import { SaveDot } from "@/components/ui/save-dot";
import { useToast } from "@/components/ui/toast";
import { Field } from "@/components/ui/form/field";
import { Input, Select, Switch, Textarea } from "@/components/ui/form/inputs";
import { VisibilitySelect } from "@/components/ui/form/visibility-select";
import { notifySaved } from "@/lib/cross-window";
import { formatDate } from "@/lib/format";
import { messages } from "@/lib/messages";
import type { VisibilityScope } from "@/lib/visibility";
import { RAG_STATUSES, type RagStatus } from "../schemas/stage-tolerance";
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
import type { ReportPages } from "../exports/pdf-report";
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
  PSR: [
    "executiveSummary",
    "statusComment",
    "scheduleNotes",
    "financialNotes",
    "decisionsRequired",
  ],
};

const STATUS_PACK_RAGS = ["scheduleRag", "budgetRag", "scopeRag", "riskRag"] as const;

const BUSINESS_CASE_KEYS: FieldKey[] = [
  "benefitsAchieved",
  "residualBenefits",
  "expectedNetBenefits",
  "deviations",
  "aggregatedRiskExposure",
];

/** Whether a row has been given a name, which is what makes it a row worth saving. */
const named = (row: { name: string }) => row.name.trim() !== "";

type SaveKind = "draft" | "release" | "approvals" | "distribution";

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
  previewPages,
  canEdit,
}: {
  projectId: number;
  report: GovernanceReportDetail;
  revisions: ReportRevision[];
  approvals: ReportApproval[];
  distribution: ReportDistribution[];
  preview: DocumentBlock[];
  previewPages: ReportPages;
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
  const [overallRag, setOverallRag] = useState<RagStatus>(initialReport.overallRag);
  const [visibilityScope, setVisibilityScope] = useState<VisibilityScope>(
    initialReport.visibilityScope,
  );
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
  const [pending, start] = useTransition();
  const router = useRouter();
  const { toast } = useToast();

  /**
   * What was last saved, kept as the text it compares by, so each Save is the page's main action
   * only while what is on screen differs from it.
   */
  const draftNow = JSON.stringify({
    title,
    reportDate,
    periodStart,
    periodEnd,
    ownerName,
    clientName,
    documentLink,
    body,
  });
  const [savedDraft, setSavedDraft] = useState(draftNow);
  /**
   * A row counts once it has a name: adding a blank approver changes nothing yet, so it does not
   * wake the section's Save; filling the name in does, and a blank row is never sent.
   */
  const namedApprovals = approvals.filter(named);
  const namedRecipients = recipients.filter(named);
  const [savedApprovals, setSavedApprovals] = useState(() => JSON.stringify(namedApprovals));
  const [savedRecipients, setSavedRecipients] = useState(() => JSON.stringify(namedRecipients));
  const [editingApproval, setEditingApproval] = useState<number | null>(null);
  const [editingRecipient, setEditingRecipient] = useState<number | null>(null);
  const draftDirty = draftNow !== savedDraft;
  const approvalsDirty = JSON.stringify(namedApprovals) !== savedApprovals;
  const recipientsDirty = JSON.stringify(namedRecipients) !== savedRecipients;
  useUnsavedChangesGuard(draftDirty || approvalsDirty || recipientsDirty);

  /** A save went through: say so, and redraw the preview from what is now stored. */
  function confirmSaved() {
    toast({ variant: "success", title: R.saved });
    notifySaved();
    router.refresh();
  }

  const isFinal = report.releaseState === "Final";
  const editable = canEdit && !isFinal;
  const outstanding = unmetCriteria(body.overview.qualityCriteria);

  /**
   * Which save is running. Each section saves on its own, so only the button that was pressed
   * shows it is working; the others wait, unavailable, until it is done.
   */
  const [busy, setBusy] = useState<SaveKind | null>(null);
  const busyWith = (kind: SaveKind) => pending && busy === kind;

  function run(kind: SaveKind, work: () => Promise<void>) {
    setError(null);
    setBusy(kind);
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

  function setNewPage(key: string, on: boolean) {
    setBody((current) => {
      const rest = (current.newPageBefore ?? []).filter((item) => item !== key);
      return { ...current, newPageBefore: on ? [...rest, key] : rest } as ReportBody;
    });
  }

  function setStatusPack(key: (typeof STATUS_PACK_RAGS)[number] | "progressPct", value: string) {
    setBody((current) => {
      if (current.reportType !== "PSR") return current;
      if (key === "progressPct") {
        const pct = value.trim() === "" ? null : Math.min(100, Math.max(0, Number(value)));
        return { ...current, progressPct: pct === null || Number.isNaN(pct) ? null : pct };
      }
      return { ...current, [key]: value === "" ? null : (value as RagStatus) };
    });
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
      workPackageIds: report.workPackages.map((p) => p.id),
      riskIssueId: report.riskIssueId,
      versionLabel: report.versionLabel,
      ownerName: emptyToNull(ownerName),
      clientName: emptyToNull(clientName),
      documentLink: emptyToNull(documentLink),
      overallRag,
      visibilityScope,
      body,
    });
    if (!result.ok) {
      setError(result.error.message);
      return null;
    }
    const written = { ...report, ...result.data, body, snapshot: report.snapshot };
    setReport(written);
    setSavedDraft(draftNow);
    return written;
  }

  function saveDraft() {
    run("draft", async () => {
      if ((await writeDraft()) !== null) confirmSaved();
    });
  }

  function release() {
    run("release", async () => {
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
      confirmSaved();
    });
  }

  function saveApprovals() {
    run("approvals", async () => {
      const result = await setReportApprovalsAction({
        reportId: report.reportId,
        approvals: namedApprovals.map((row) => ({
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
      setSavedApprovals(JSON.stringify(namedApprovals));
      setApprovals(namedApprovals);
      setEditingApproval(null);
      confirmSaved();
    });
  }

  function saveDistribution() {
    run("distribution", async () => {
      const result = await setReportDistributionAction({
        reportId: report.reportId,
        recipients: namedRecipients.map((row) => ({
          stakeholderId: toId(row.stakeholderId),
          name: row.name,
          title: emptyToNull(row.title),
          dateOfIssue: emptyToNull(row.dateOfIssue),
          versionLabel: report.versionLabel,
        })),
      });
      if (!result.ok) return setError(result.error.message);
      setSavedRecipients(JSON.stringify(namedRecipients));
      setRecipients(namedRecipients);
      setEditingRecipient(null);
      confirmSaved();
    });
  }

  const prose = PROSE_BY_TYPE[report.reportType] ?? [];
  const bodyRecord = body as unknown as Record<string, unknown>;
  const businessCase =
    body.reportType === "ESR" || body.reportType === "EPR" ? body.businessCaseReview : null;

  const base = `/api/projects/${projectId}/governance/reports/${report.reportId}`;

  /** One approver's or recipient's row, changed in place. */
  const editApproval = (index: number, change: Partial<ApprovalRow>) =>
    setApprovals((rows) => rows.map((r, i) => (i === index ? { ...r, ...change } : r)));
  const editRecipient = (index: number, change: Partial<RecipientRow>) =>
    setRecipients((rows) => rows.map((r, i) => (i === index ? { ...r, ...change } : r)));

  /** Closing a row's fields: a row left without a name was never really added, so it goes. */
  function closeApproval() {
    setApprovals((rows) => rows.filter(named));
    setEditingApproval(null);
  }
  function closeRecipient() {
    setRecipients((rows) => rows.filter(named));
    setEditingRecipient(null);
  }
  function removeApproval(index: number) {
    setApprovals((rows) => rows.filter((_, i) => i !== index));
    setEditingApproval(null);
  }
  function removeRecipient(index: number) {
    setRecipients((rows) => rows.filter((_, i) => i !== index));
    setEditingRecipient(null);
  }

  return (
    <div data-testid="governance-report-editor" className="flex flex-col gap-3">
      <PageHeader
        title={report.title}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <SaveDot pending={draftDirty} label={R.unsaved} testId="report-unsaved" />
            <DownloadMenu
              size="compact"
              testId="report-download"
              word={`${base}/docx`}
              pdf={`${base}/pdf`}
              print={`/projects/${projectId}/governance/reports/${report.reportId}/print`}
            />
            {editable ? (
              <>
                <Button
                  type="button"
                  size="compact"
                  variant="secondary"
                  pending={busyWith("release")}
                  disabled={pending || outstanding.length > 0}
                  onClick={release}
                >
                  {R.finalize}
                </Button>
                <SaveButton
                  size="compact"
                  dirty={draftDirty}
                  pending={busyWith("draft")}
                  disabled={pending && busy !== "draft"}
                  onClick={saveDraft}
                  data-testid="report-save"
                >
                  {R.saveDraft}
                </SaveButton>
              </>
            ) : null}
          </div>
        }
      />
      <ErrorSummary message={error} />
      {isFinal ? <p className="text-xs text-ink-muted">{R.finalLocked}</p> : null}

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <Card
            id="report-details"
            title={R.details}
            action={
              <span className="flex min-w-0 items-center gap-2 text-xs text-ink-muted">
                <Badge value={isFinal ? R.final : R.draft} tone={isFinal ? "green" : "gray"} />
                <span className="truncate font-medium text-ink">{report.documentNumber}</span>
                <span>
                  {R.version} {report.versionLabel}
                </span>
              </span>
            }
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Field label={R.reportTitle} name="title">
                  <Input
                    value={title}
                    maxLength={255}
                    disabled={!editable}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </Field>
              </div>
              <Field label={R.reportDate} name="reportDate">
                <Input
                  type="date"
                  value={reportDate}
                  disabled={!editable}
                  onChange={(e) => setReportDate(e.target.value)}
                />
              </Field>
              <div className="grid grid-cols-2 gap-3">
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
              </div>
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
              <div className="sm:col-span-2">
                <Field label={R.documentLink} name="documentLink">
                  <Input
                    value={documentLink}
                    maxLength={500}
                    disabled={!editable}
                    onChange={(e) => setDocumentLink(e.target.value)}
                  />
                </Field>
              </div>
              <Field label={R.overallRag} name="overallRag">
                <Select
                  value={overallRag}
                  disabled={!editable}
                  onChange={(e) => setOverallRag(e.target.value as RagStatus)}
                >
                  {RAG_STATUSES.map((rag) => (
                    <option key={rag} value={rag}>
                      {messages.governance.rag[rag]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={messages.visibility.label} name="visibilityScope">
                <VisibilitySelect
                  value={visibilityScope}
                  disabled={!editable}
                  onChange={setVisibilityScope}
                  testId="report-visibility"
                />
              </Field>
            </div>
            {report.workPackages.length > 0 ? (
              <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line pt-3">
                <span className="mr-1 text-xs text-ink-muted">{R.workPackages}</span>
                {report.workPackages.map((wp) => (
                  <span
                    key={wp.id}
                    className="rounded-full bg-surface-sunken px-2 py-0.5 text-xs text-ink"
                  >
                    {wp.name}
                  </span>
                ))}
              </div>
            ) : null}
          </Card>

          {body.reportType === "PSR" ? (
            <Card id="report-status-pack" title={R.statusPackAreas}>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <Field label={F.progressPct} name="progressPct">
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    value={body.progressPct === null ? "" : String(body.progressPct)}
                    disabled={!editable}
                    onChange={(e) => setStatusPack("progressPct", e.target.value)}
                  />
                </Field>
                {STATUS_PACK_RAGS.map((key) => (
                  <Field key={key} label={F[key]} name={key}>
                    <Select
                      value={body[key] ?? ""}
                      disabled={!editable}
                      onChange={(e) => setStatusPack(key, e.target.value)}
                    >
                      <option value="">{messages.governance.rag.none}</option>
                      {RAG_STATUSES.map((rag) => (
                        <option key={rag} value={rag}>
                          {messages.governance.rag[rag]}
                        </option>
                      ))}
                    </Select>
                  </Field>
                ))}
              </div>
            </Card>
          ) : null}

          <Card
            id="report-gate"
            title={R.gate}
            flush
            action={
              <span
                className={`rounded-full px-1.5 text-xs font-medium tabular-nums ${
                  outstanding.length === 0
                    ? "bg-success-soft text-success"
                    : "bg-surface-sunken text-ink-muted"
                }`}
              >
                {R.gateCount(
                  body.overview.qualityCriteria.length - outstanding.length,
                  body.overview.qualityCriteria.length,
                )}
              </span>
            }
          >
            <ul className="divide-y divide-line">
              {body.overview.qualityCriteria.map((criterion, index) => (
                <li key={criterion.text} className="px-4 py-1">
                  <Switch
                    label={criterion.text}
                    checked={criterion.met}
                    disabled={!editable}
                    onChange={(e) => setCriterion(index, e.target.checked)}
                  />
                </li>
              ))}
            </ul>
          </Card>

          <Card id="report-content" title={R.content} flush>
            <div className="divide-y divide-line">
              {prose.map((key) => (
                <div key={key} className="flex flex-col gap-1 px-4 py-3">
                  <Field label={F[key]} name={key}>
                    <Textarea
                      value={String(bodyRecord[key] ?? "")}
                      rows={3}
                      disabled={!editable}
                      onChange={(e) => setProse(key, e.target.value)}
                    />
                  </Field>
                  <Switch
                    data-testid={`new-page-${key}`}
                    label={R.newPageBefore}
                    checked={(body.newPageBefore ?? []).includes(key)}
                    disabled={!editable}
                    onChange={(e) => setNewPage(key, e.target.checked)}
                  />
                </div>
              ))}
            </div>
          </Card>

          {businessCase !== null ? (
            <Card id="report-business-case" title={R.businessCaseReview}>
              <div className="flex flex-col gap-3">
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
              </div>
            </Card>
          ) : null}

          <Card
            id="report-approvals"
            title={R.approvals}
            testId="report-approvals"
            flush
            action={
              canEdit ? (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    size="compact"
                    disabled={editingApproval !== null && !named(approvals[editingApproval]!)}
                    onClick={() => {
                      setApprovals((rows) => [
                        ...rows.filter(named),
                        {
                          approverUserId: "",
                          name: "",
                          title: "",
                          signatureText: "",
                          approvalStatus: "Pending",
                          dateOfIssue: "",
                        },
                      ]);
                      setEditingApproval(namedApprovals.length);
                    }}
                  >
                    {R.addApprover}
                  </Button>
                  <SaveButton
                    size="compact"
                    dirty={approvalsDirty}
                    pending={busyWith("approvals")}
                    disabled={pending && busy !== "approvals"}
                    onClick={saveApprovals}
                    data-testid="save-approvals"
                  >
                    {R.saveApprovals}
                  </SaveButton>
                </>
              ) : null
            }
          >
            {approvals.length === 0 ? (
              <p className="px-4 py-3 text-xs text-ink-muted">{R.noApprovals}</p>
            ) : (
              <ul className="divide-y divide-line">
                {approvals.map((row, index) =>
                  editingApproval === index ? (
                    <li key={index} className="flex flex-col gap-3 bg-surface-sunken px-4 py-3">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Field label={R.approverName} name={`approval-name-${index}`}>
                          <Input
                            autoFocus
                            value={row.name}
                            maxLength={255}
                            onChange={(e) => editApproval(index, { name: e.target.value })}
                          />
                        </Field>
                        <Field label={R.approverTitle} name={`approval-title-${index}`}>
                          <Input
                            value={row.title}
                            maxLength={255}
                            onChange={(e) => editApproval(index, { title: e.target.value })}
                          />
                        </Field>
                        <Field label={R.approvalStatus} name={`approval-status-${index}`}>
                          <Select
                            value={row.approvalStatus}
                            onChange={(e) =>
                              editApproval(index, {
                                approvalStatus: e.target.value as ApprovalStatus,
                              })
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
                            onChange={(e) => editApproval(index, { dateOfIssue: e.target.value })}
                          />
                        </Field>
                      </div>
                      <RowEditEnd
                        name={row.name}
                        onRemove={() => removeApproval(index)}
                        onDone={closeApproval}
                      />
                    </li>
                  ) : (
                    <PersonRow
                      key={index}
                      name={row.name}
                      title={row.title}
                      date={row.dateOfIssue}
                      status={
                        <Badge
                          value={R.statuses[row.approvalStatus]}
                          tone={STATUS_TONES[row.approvalStatus]}
                        />
                      }
                      canEdit={canEdit}
                      onEdit={() => {
                        closeApproval();
                        setEditingApproval(approvals.filter(named).indexOf(row));
                      }}
                      onRemove={() => removeApproval(index)}
                    />
                  ),
                )}
              </ul>
            )}
          </Card>

          <Card
            id="report-distribution"
            title={R.distribution}
            testId="report-distribution"
            flush
            action={
              canEdit ? (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    size="compact"
                    disabled={editingRecipient !== null && !named(recipients[editingRecipient]!)}
                    onClick={() => {
                      setRecipients((rows) => [
                        ...rows.filter(named),
                        { stakeholderId: "", name: "", title: "", dateOfIssue: "" },
                      ]);
                      setEditingRecipient(namedRecipients.length);
                    }}
                  >
                    {R.addRecipient}
                  </Button>
                  <SaveButton
                    size="compact"
                    dirty={recipientsDirty}
                    pending={busyWith("distribution")}
                    disabled={pending && busy !== "distribution"}
                    onClick={saveDistribution}
                    data-testid="save-distribution"
                  >
                    {R.saveDistribution}
                  </SaveButton>
                </>
              ) : null
            }
          >
            {recipients.length === 0 ? (
              <p className="px-4 py-3 text-xs text-ink-muted">{R.noDistribution}</p>
            ) : (
              <ul className="divide-y divide-line">
                {recipients.map((row, index) =>
                  editingRecipient === index ? (
                    <li key={index} className="flex flex-col gap-3 bg-surface-sunken px-4 py-3">
                      <div className="grid gap-3 sm:grid-cols-3">
                        <Field label={R.approverName} name={`recipient-name-${index}`}>
                          <Input
                            autoFocus
                            value={row.name}
                            maxLength={255}
                            onChange={(e) => editRecipient(index, { name: e.target.value })}
                          />
                        </Field>
                        <Field label={R.approverTitle} name={`recipient-title-${index}`}>
                          <Input
                            value={row.title}
                            maxLength={255}
                            onChange={(e) => editRecipient(index, { title: e.target.value })}
                          />
                        </Field>
                        <Field label={R.dateOfIssue} name={`recipient-date-${index}`}>
                          <Input
                            type="date"
                            value={row.dateOfIssue}
                            onChange={(e) => editRecipient(index, { dateOfIssue: e.target.value })}
                          />
                        </Field>
                      </div>
                      <RowEditEnd
                        name={row.name}
                        onRemove={() => removeRecipient(index)}
                        onDone={closeRecipient}
                      />
                    </li>
                  ) : (
                    <PersonRow
                      key={index}
                      name={row.name}
                      title={row.title}
                      date={row.dateOfIssue}
                      canEdit={canEdit}
                      onEdit={() => {
                        closeRecipient();
                        setEditingRecipient(recipients.filter(named).indexOf(row));
                      }}
                      onRemove={() => removeRecipient(index)}
                    />
                  ),
                )}
              </ul>
            )}
          </Card>

          <Card id="report-revisions" title={R.revisions} flush>
            <ul className="divide-y divide-line">
              {revisions.map((revision) => (
                <li
                  key={revision.revisionId}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2"
                >
                  <span className="rounded-full bg-surface-sunken px-1.5 text-xs font-medium tabular-nums text-ink">
                    {revision.versionLabel}
                  </span>
                  <span className="min-w-0 flex-1 text-sm text-ink">
                    {revision.summaryOfChanges ?? R.notSet}
                  </span>
                  <span className="text-xs text-ink-muted tabular-nums">
                    {revision.revisionDate ? formatDate(revision.revisionDate) : R.notSet}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </div>

        <aside
          aria-labelledby="report-preview-title"
          className="min-w-0 overflow-hidden rounded-xl border border-line bg-surface xl:sticky xl:top-4"
        >
          <div className="flex min-h-12 items-center border-b border-line px-4 py-2">
            <h2 id="report-preview-title" className="text-sm font-semibold text-ink">
              {R.preview}
            </h2>
          </div>
          <div className="bg-surface-sunken p-3 xl:max-h-[calc(100dvh-9rem)] xl:overflow-y-auto">
            <div className="rounded-md border border-line bg-surface px-6 py-8 shadow-sm sm:px-10">
              <ReportBlocksView blocks={preview} pages={previewPages} />
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

const STATUS_TONES: Record<ApprovalStatus, "green" | "red" | "gray"> = {
  Approved: "green",
  Rejected: "red",
  Pending: "gray",
};

/**
 * An approver or recipient as one line of the list, the alert rows' shape: name and title on the
 * left; the date of issue and, for an approver, the status in fixed columns so every row lines
 * up; then Edit and Remove.
 */
function PersonRow({
  name,
  title,
  date,
  status,
  canEdit,
  onEdit,
  onRemove,
}: {
  name: string;
  title: string;
  date: string;
  status?: React.ReactNode;
  canEdit: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const who = (
    <>
      <span className="truncate text-sm text-ink group-hover/who:text-accent">{name}</span>
      {title ? <span className="truncate text-xs text-ink-muted">{title}</span> : null}
    </>
  );
  return (
    <li className="flex items-center gap-3 px-4 py-2">
      {canEdit ? (
        <button
          type="button"
          onClick={onEdit}
          className="group/who flex min-w-0 flex-1 items-baseline gap-2 rounded-md text-left focus-visible:outline-2 focus-visible:outline-focus"
        >
          {who}
        </button>
      ) : (
        <span className="flex min-w-0 flex-1 items-baseline gap-2">{who}</span>
      )}
      <span className="w-20 shrink-0 text-right text-xs text-ink-muted tabular-nums">
        {date ? formatDate(date) : ""}
      </span>
      {status ? <span className="flex w-20 shrink-0 justify-end">{status}</span> : null}
      {canEdit ? (
        <div className="flex shrink-0 gap-0.5 text-ink-muted">
          <Button
            type="button"
            size="mini"
            variant="ghost"
            aria-label={R.editRow(name)}
            onClick={onEdit}
          >
            <EditIcon />
          </Button>
          <Button
            type="button"
            size="mini"
            variant="ghost"
            aria-label={R.removeRowOf(name)}
            className="hover:text-danger"
            onClick={onRemove}
          >
            <BinIcon />
          </Button>
        </div>
      ) : null}
    </li>
  );
}

/** The foot of a row open for editing: Remove at the left, Done at the right. */
function RowEditEnd({
  name,
  onRemove,
  onDone,
}: {
  name: string;
  onRemove: () => void;
  onDone: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <Button
        type="button"
        size="mini"
        variant="ghost"
        className="text-ink-muted hover:text-danger"
        aria-label={name ? R.removeRowOf(name) : undefined}
        onClick={onRemove}
      >
        <BinIcon />
        {R.removeRow}
      </Button>
      <Button type="button" size="mini" variant="secondary" onClick={onDone}>
        {R.done}
      </Button>
    </div>
  );
}
