"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { documentActions } from "@/components/ui/document-actions";
import { RowActions } from "@/components/ui/row-actions";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { useUnsavedChangesGuard } from "@/components/ui/form/use-unsaved-changes-guard";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { SaveButton } from "@/components/ui/save-button";
import { SaveDot } from "@/components/ui/save-dot";
import { useToast } from "@/components/ui/toast";
import { Field } from "@/components/ui/form/field";
import { Input, Select, Switch, Textarea } from "@/components/ui/form/inputs";
import { VisibilitySelect } from "@/components/ui/form/visibility-select";
import { notifySaved } from "@/lib/cross-window";
import { errors } from "@/lib/messages/common";
import { governance } from "@/lib/messages/governance";
import { visibility } from "@/lib/messages/projects";
import type { VisibilityScope } from "@/lib/visibility";
import { PersonPicker } from "@/modules/people/components/person-picker";
import { RAG_STATUSES, type RagStatus } from "../schemas/stage-tolerance";
import {
  finalizeGovernanceReportAction,
  setReportApprovalsAction,
  setReportDistributionAction,
  updateGovernanceReportAction,
} from "../actions";
import { unmetCriteria } from "../domain/quality-criteria";
import {
  type GovernanceReportDetail,
  type ReportApproval,
  type ReportBody,
  type ReportDistribution,
  type ReportRevision,
} from "../schemas/report";
import type { ReportPages } from "../exports/pdf-report";
import { ReportBlocksView } from "./report-blocks-view";
import {
  ReportCoverPanels,
  namedRow as named,
  type ApprovalRow,
  type RecipientRow,
} from "./report-cover-panels";
import type { DocumentBlock } from "../exports/report-document";

const R = governance.reports;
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

type SaveKind = "draft" | "release" | "approvals" | "distribution";
const emptyToNull = (value: string) => (value.trim() === "" ? null : value);
const toId = (value: string) => (value === "" ? null : Number(value));
const idValue = (value: number | null) => (value === null ? "" : String(value));

const toApprovalRows = (rows: ReportApproval[], prefix: string): ApprovalRow[] =>
  rows.map((row, index) => ({
    clientKey: `${prefix}-a-${index}`,
    approverUserId: idValue(row.approverUserId),
    personId: idValue(row.personId),
    name: row.name,
    title: row.title ?? "",
    signatureText: row.signatureText ?? "",
    approvalStatus: row.approvalStatus,
    dateOfIssue: row.dateOfIssue ?? "",
  }));

const toRecipientRows = (rows: ReportDistribution[], prefix: string): RecipientRow[] =>
  rows.map((row, index) => ({
    clientKey: `${prefix}-r-${index}`,
    stakeholderId: idValue(row.stakeholderId),
    personId: idValue(row.personId),
    name: row.name,
    title: row.title ?? "",
    dateOfIssue: row.dateOfIssue ?? "",
  }));

const approvalComparable = (rows: ApprovalRow[]) =>
  rows.filter(named).map((row) => ({
    approverUserId: row.approverUserId,
    personId: row.personId,
    name: row.name,
    title: row.title,
    signatureText: row.signatureText,
    approvalStatus: row.approvalStatus,
    dateOfIssue: row.dateOfIssue,
  }));

const recipientComparable = (rows: RecipientRow[]) =>
  rows.filter(named).map((row) => ({
    stakeholderId: row.stakeholderId,
    personId: row.personId,
    name: row.name,
    title: row.title,
    dateOfIssue: row.dateOfIssue,
  }));

const draftSnapshotFor = (r: {
  title: string;
  reportDate: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  ownerName: string | null;
  ownerPersonId?: number | string | null;
  clientName: string | null;
  documentLink: string | null;
  overallRag: RagStatus;
  visibilityScope: VisibilityScope;
  body: ReportBody;
}) =>
  JSON.stringify({
    title: r.title,
    reportDate: r.reportDate ?? "",
    periodStart: r.periodStart ?? "",
    periodEnd: r.periodEnd ?? "",
    ownerName: r.ownerName ?? "",
    ownerPersonId: String(r.ownerPersonId ?? ""),
    clientName: r.clientName ?? "",
    documentLink: r.documentLink ?? "",
    overallRag: r.overallRag,
    visibilityScope: r.visibilityScope,
    body: r.body,
  });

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
  const [fromServerReport, setFromServerReport] = useState(initialReport);
  const [body, setBody] = useState<ReportBody>(initialReport.body);
  const [title, setTitle] = useState(initialReport.title);
  const [reportDate, setReportDate] = useState(initialReport.reportDate ?? "");
  const [periodStart, setPeriodStart] = useState(initialReport.periodStart ?? "");
  const [periodEnd, setPeriodEnd] = useState(initialReport.periodEnd ?? "");
  const [ownerName, setOwnerName] = useState(initialReport.ownerName ?? "");
  const [ownerPersonId, setOwnerPersonId] = useState(String(initialReport.ownerPersonId ?? ""));
  const [clientName, setClientName] = useState(initialReport.clientName ?? "");
  const [documentLink, setDocumentLink] = useState(initialReport.documentLink ?? "");
  const [overallRag, setOverallRag] = useState<RagStatus>(initialReport.overallRag);
  const [visibilityScope, setVisibilityScope] = useState<VisibilityScope>(
    initialReport.visibilityScope,
  );
  const rowKeySeqRef = useRef(0);
  const [approvalSyncId, setApprovalSyncId] = useState(0);
  const [recipientSyncId, setRecipientSyncId] = useState(0);
  const [approvals, setApprovals] = useState<ApprovalRow[]>(() =>
    toApprovalRows(initialApprovals, "init"),
  );
  const [fromServerApprovals, setFromServerApprovals] = useState(initialApprovals);
  const [recipients, setRecipients] = useState<RecipientRow[]>(() =>
    toRecipientRows(initialDistribution, "init"),
  );
  const [fromServerDistribution, setFromServerDistribution] = useState(initialDistribution);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const { toast } = useToast();

  /**
   * What was last saved, kept as the text it compares by, so each Save is the page's main action
   * only while what is on screen differs from it.
   */
  const draftNow = draftSnapshotFor({
    title,
    reportDate,
    periodStart,
    periodEnd,
    ownerName,
    ownerPersonId,
    clientName,
    documentLink,
    overallRag,
    visibilityScope,
    body,
  });
  const [savedDraft, setSavedDraft] = useState(draftNow);
  /**
   * A row counts once it has a name: adding a blank approver changes nothing yet, so it does not
   * wake the section's Save; filling the name in does, and a blank row is never sent.
   */
  const namedApprovals = approvals.filter(named);
  const namedRecipients = recipients.filter(named);
  const [savedApprovals, setSavedApprovals] = useState(() =>
    JSON.stringify(approvalComparable(approvals)),
  );
  const [savedRecipients, setSavedRecipients] = useState(() =>
    JSON.stringify(recipientComparable(recipients)),
  );
  const [editingApprovalKey, setEditingApprovalKey] = useState<string | null>(null);
  const [editingRecipientKey, setEditingRecipientKey] = useState<string | null>(null);
  const approvalsRevRef = useRef(0);
  const recipientsRevRef = useRef(0);
  const draftDirty = draftNow !== savedDraft;
  const approvalsDirty = JSON.stringify(approvalComparable(approvals)) !== savedApprovals;
  const recipientsDirty = JSON.stringify(recipientComparable(recipients)) !== savedRecipients;

  function applyReportFromServer(next: GovernanceReportDetail) {
    setReport(next);
    setBody(next.body);
    setTitle(next.title);
    setReportDate(next.reportDate ?? "");
    setPeriodStart(next.periodStart ?? "");
    setPeriodEnd(next.periodEnd ?? "");
    setOwnerName(next.ownerName ?? "");
    setOwnerPersonId(String(next.ownerPersonId ?? ""));
    setClientName(next.clientName ?? "");
    setDocumentLink(next.documentLink ?? "");
    setOverallRag(next.overallRag);
    setVisibilityScope(next.visibilityScope);
    setSavedDraft(draftSnapshotFor(next));
  }

  if (fromServerReport !== initialReport) {
    setFromServerReport(initialReport);
    if (!draftDirty || initialReport.releaseState === "Final") {
      applyReportFromServer(initialReport);
    }
  }
  if (fromServerApprovals !== initialApprovals) {
    setFromServerApprovals(initialApprovals);
    if (!approvalsDirty) {
      const nextSyncId = approvalSyncId + 1;
      setApprovalSyncId(nextSyncId);
      const next = toApprovalRows(initialApprovals, `srv-a${nextSyncId}`);
      setApprovals(next);
      setSavedApprovals(JSON.stringify(approvalComparable(next)));
      setEditingApprovalKey(null);
    }
  }
  if (fromServerDistribution !== initialDistribution) {
    setFromServerDistribution(initialDistribution);
    if (!recipientsDirty) {
      const nextSyncId = recipientSyncId + 1;
      setRecipientSyncId(nextSyncId);
      const next = toRecipientRows(initialDistribution, `srv-r${nextSyncId}`);
      setRecipients(next);
      setSavedRecipients(JSON.stringify(recipientComparable(next)));
      setEditingRecipientKey(null);
    }
  }

  const isFinal = report.releaseState === "Final";
  const editable = canEdit && !isFinal;
  const activeDraftDirty = editable && draftDirty;
  useUnsavedChangesGuard(activeDraftDirty || (canEdit && (approvalsDirty || recipientsDirty)));

  /** A save went through: say so, and redraw the preview from what is now stored. */
  function confirmSaved() {
    toast({ variant: "success", title: R.saved });
    notifySaved();
    router.refresh();
  }

  const outstanding = unmetCriteria(body.overview.qualityCriteria);

  /**
   * Which save is running. Each section saves on its own, so only the button that was pressed
   * shows it is working; the others wait, unavailable, until it is done.
   */
  const [busy, setBusy] = useState<SaveKind | null>(null);
  const busyWith = (kind: SaveKind) => pending && busy === kind;
  const draftInputsDisabled = !editable || busyWith("release");

  function run(kind: SaveKind, work: () => Promise<void>) {
    setError(null);
    setBusy(kind);
    start(async () => {
      try {
        await work();
      } catch {
        setError(errors.INTERNAL);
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
      ownerPersonId,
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
    const written: GovernanceReportDetail = {
      ...report,
      ...result.data,
      body,
      snapshot: report.snapshot,
    };
    // Typing carries on during a save, so the fields stay as they are and only what was sent counts as saved.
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
      const finalized: GovernanceReportDetail = {
        ...current,
        ...result.data,
        body: current.body,
        snapshot: current.snapshot,
      };
      applyReportFromServer(finalized);
      confirmSaved();
    });
  }

  function saveApprovals() {
    const snapshot = namedApprovals;
    const savedJson = JSON.stringify(approvalComparable(snapshot));
    const revAtStart = approvalsRevRef.current;
    run("approvals", async () => {
      const result = await setReportApprovalsAction({
        reportId: report.reportId,
        approvals: snapshot.map((row) => ({
          approverUserId: toId(row.approverUserId),
          personId: toId(row.personId),
          name: row.name,
          title: emptyToNull(row.title),
          signatureText: emptyToNull(row.signatureText),
          approvalStatus: row.approvalStatus,
          dateOfIssue: emptyToNull(row.dateOfIssue),
          versionLabel: report.versionLabel,
        })),
      });
      if (!result.ok) return setError(result.error.message);
      setSavedApprovals(savedJson);
      if (approvalsRevRef.current === revAtStart) {
        setApprovals(snapshot);
        setEditingApprovalKey(null);
      }
      confirmSaved();
    });
  }

  function saveDistribution() {
    const snapshot = namedRecipients;
    const savedJson = JSON.stringify(recipientComparable(snapshot));
    const revAtStart = recipientsRevRef.current;
    run("distribution", async () => {
      const result = await setReportDistributionAction({
        reportId: report.reportId,
        recipients: snapshot.map((row) => ({
          stakeholderId: toId(row.stakeholderId),
          personId: toId(row.personId),
          name: row.name,
          title: emptyToNull(row.title),
          dateOfIssue: emptyToNull(row.dateOfIssue),
          versionLabel: report.versionLabel,
        })),
      });
      if (!result.ok) return setError(result.error.message);
      setSavedRecipients(savedJson);
      if (recipientsRevRef.current === revAtStart) {
        setRecipients(snapshot);
        setEditingRecipientKey(null);
      }
      confirmSaved();
    });
  }

  const prose = PROSE_BY_TYPE[report.reportType] ?? [];
  const bodyRecord = body as unknown as Record<string, unknown>;
  const businessCase =
    body.reportType === "ESR" || body.reportType === "EPR" ? body.businessCaseReview : null;

  const base = `/api/projects/${projectId}/governance/reports/${report.reportId}`;

  /** One approver's or recipient's row, changed in place. */
  const editApproval = (clientKey: string, change: Partial<ApprovalRow>) => {
    approvalsRevRef.current += 1;
    setApprovals((rows) => rows.map((r) => (r.clientKey === clientKey ? { ...r, ...change } : r)));
  };
  const editRecipient = (clientKey: string, change: Partial<RecipientRow>) => {
    recipientsRevRef.current += 1;
    setRecipients((rows) => rows.map((r) => (r.clientKey === clientKey ? { ...r, ...change } : r)));
  };

  /** Closing a row's fields: a row left without a name was never really added, so it goes. */
  function closeApproval() {
    setApprovals((rows) => rows.filter(named));
    setEditingApprovalKey(null);
  }
  function closeRecipient() {
    setRecipients((rows) => rows.filter(named));
    setEditingRecipientKey(null);
  }
  function removeApproval(clientKey: string) {
    approvalsRevRef.current += 1;
    setApprovals((rows) => rows.filter((r) => r.clientKey !== clientKey));
    if (editingApprovalKey === clientKey) setEditingApprovalKey(null);
  }
  function removeRecipient(clientKey: string) {
    recipientsRevRef.current += 1;
    setRecipients((rows) => rows.filter((r) => r.clientKey !== clientKey));
    if (editingRecipientKey === clientKey) setEditingRecipientKey(null);
  }

  const editingApprovalRow = approvals.find((r) => r.clientKey === editingApprovalKey) ?? null;
  const editingRecipientRow = recipients.find((r) => r.clientKey === editingRecipientKey) ?? null;

  return (
    <div data-testid="governance-report-editor" className="flex flex-col gap-3">
      <PageHeader
        title={report.title}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <SaveDot pending={activeDraftDirty} label={R.unsaved} testId="report-unsaved" />
            <RowActions
              testId="report-download"
              className="max-w-max grow basis-40"
              actions={documentActions({
                title: report.title,
                testId: "report-download",
                word: `${base}/docx`,
                pdf: `${base}/pdf`,
                print: `/projects/${projectId}/governance/reports/${report.reportId}/print`,
              })}
            />
            {editable ? (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  pending={busyWith("release")}
                  disabled={pending || outstanding.length > 0}
                  onClick={release}
                >
                  {R.finalize}
                </Button>
                <SaveButton
                  dirty={activeDraftDirty}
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
                    disabled={draftInputsDisabled}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </Field>
              </div>
              <Field label={R.reportDate} name="reportDate">
                <Input
                  type="date"
                  value={reportDate}
                  disabled={draftInputsDisabled}
                  onChange={(e) => setReportDate(e.target.value)}
                />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label={R.periodStart} name="periodStart">
                  <Input
                    type="date"
                    value={periodStart}
                    disabled={draftInputsDisabled}
                    onChange={(e) => setPeriodStart(e.target.value)}
                  />
                </Field>
                <Field label={R.periodEnd} name="periodEnd">
                  <Input
                    type="date"
                    value={periodEnd}
                    disabled={draftInputsDisabled}
                    onChange={(e) => setPeriodEnd(e.target.value)}
                  />
                </Field>
              </div>
              <Field label={R.owner} name="ownerName">
                {draftInputsDisabled ? (
                  <Input value={ownerName} disabled />
                ) : (
                  <PersonPicker
                    key={report.rowVer}
                    personIdName="ownerPersonId"
                    textName="ownerName"
                    defaultPersonId={Number(ownerPersonId) || null}
                    defaultPersonName={ownerName}
                    defaultText={ownerName}
                    keepName
                    onValue={(name, personId) => {
                      setOwnerName(name);
                      setOwnerPersonId(personId);
                    }}
                  />
                )}
              </Field>
              <Field label={R.client} name="clientName">
                <Input
                  value={clientName}
                  maxLength={255}
                  disabled={draftInputsDisabled}
                  onChange={(e) => setClientName(e.target.value)}
                />
              </Field>
              <div className="sm:col-span-2">
                <Field label={R.documentLink} name="documentLink">
                  <Input
                    value={documentLink}
                    maxLength={500}
                    disabled={draftInputsDisabled}
                    onChange={(e) => setDocumentLink(e.target.value)}
                  />
                </Field>
              </div>
              <Field label={R.overallRag} name="overallRag">
                <Select
                  value={overallRag}
                  disabled={draftInputsDisabled}
                  onChange={(e) => setOverallRag(e.target.value as RagStatus)}
                >
                  {RAG_STATUSES.map((rag) => (
                    <option key={rag} value={rag}>
                      {governance.rag[rag]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={visibility.label} name="visibilityScope">
                <VisibilitySelect
                  value={visibilityScope}
                  disabled={draftInputsDisabled}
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
                    disabled={draftInputsDisabled}
                    onChange={(e) => setStatusPack("progressPct", e.target.value)}
                  />
                </Field>
                {STATUS_PACK_RAGS.map((key) => (
                  <Field key={key} label={F[key]} name={key}>
                    <Select
                      value={body[key] ?? ""}
                      disabled={draftInputsDisabled}
                      onChange={(e) => setStatusPack(key, e.target.value)}
                    >
                      <option value="">{governance.rag.none}</option>
                      {RAG_STATUSES.map((rag) => (
                        <option key={rag} value={rag}>
                          {governance.rag[rag]}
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
                    disabled={draftInputsDisabled}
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
                      disabled={draftInputsDisabled}
                      onChange={(e) => setProse(key, e.target.value)}
                    />
                  </Field>
                  <Switch
                    data-testid={`new-page-${key}`}
                    label={R.newPageBefore}
                    checked={(body.newPageBefore ?? []).includes(key)}
                    disabled={draftInputsDisabled}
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
                      disabled={draftInputsDisabled}
                      onChange={(e) => setBusinessCase(key, e.target.value)}
                    />
                  </Field>
                ))}
              </div>
            </Card>
          ) : null}

          <ReportCoverPanels
            canEdit={canEdit}
            pending={pending}
            busyKind={busy}
            approvals={approvals}
            approvalsDirty={approvalsDirty}
            editingApprovalKey={editingApprovalKey}
            canAddApprover={editingApprovalRow === null || named(editingApprovalRow)}
            onAddApprover={() => {
              approvalsRevRef.current += 1;
              rowKeySeqRef.current += 1;
              const clientKey = `approval-new-${rowKeySeqRef.current}`;
              setApprovals((rows) => [
                ...rows.filter(named),
                {
                  clientKey,
                  approverUserId: "",
                  personId: "",
                  name: "",
                  title: "",
                  signatureText: "",
                  approvalStatus: "Pending",
                  dateOfIssue: "",
                },
              ]);
              setEditingApprovalKey(clientKey);
            }}
            startEditApproval={(clientKey) => {
              closeApproval();
              setEditingApprovalKey(clientKey);
            }}
            editApproval={editApproval}
            removeApproval={removeApproval}
            closeApproval={closeApproval}
            saveApprovals={saveApprovals}
            recipients={recipients}
            recipientsDirty={recipientsDirty}
            editingRecipientKey={editingRecipientKey}
            canAddRecipient={editingRecipientRow === null || named(editingRecipientRow)}
            onAddRecipient={() => {
              recipientsRevRef.current += 1;
              rowKeySeqRef.current += 1;
              const clientKey = `recipient-new-${rowKeySeqRef.current}`;
              setRecipients((rows) => [
                ...rows.filter(named),
                {
                  clientKey,
                  stakeholderId: "",
                  personId: "",
                  name: "",
                  title: "",
                  dateOfIssue: "",
                },
              ]);
              setEditingRecipientKey(clientKey);
            }}
            startEditRecipient={(clientKey) => {
              closeRecipient();
              setEditingRecipientKey(clientKey);
            }}
            editRecipient={editRecipient}
            removeRecipient={removeRecipient}
            closeRecipient={closeRecipient}
            saveDistribution={saveDistribution}
            revisions={revisions}
          />
        </div>

        <aside
          aria-labelledby="report-preview-title"
          className="min-w-0 overflow-hidden rounded-xl border border-line bg-surface xl:sticky xl:top-4"
        >
          <div className="flex min-h-control items-center border-b border-line px-pad py-1.5">
            <h2 id="report-preview-title" className="text-heading font-semibold text-ink">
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
