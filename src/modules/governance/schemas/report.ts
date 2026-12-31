import { z } from "zod";
import { optionalPersonId } from "@/modules/people/schemas/person-ref";
import { AppError } from "@/lib/errors";
import { messages } from "@/lib/messages";
import { visibilityScopeSchema } from "@/lib/visibility";
import { MAX_ITEM_NAME_LENGTH } from "@/modules/key-deliverables/schemas/key-deliverable";
import { RAG_STATUSES } from "./stage-tolerance";

/**
 * Governance reports (migration 121): the eight management documents a PRINCE2 board reads, and
 * the cover block every one of them carries.
 *
 * `BodyJson` is a discriminated union on `reportType` — one strict object per document, so a key
 * no report has is rejected at the boundary rather than stored. There is no `z.unknown()` here
 * and none may be added: the whole point of a typed body is that an export never has to guess
 * what a report holds.
 */

/** The eight documents, by the code their document number carries. */
/** The PRINCE2 documents, then the status pack any project may send its sponsor and client. */
export const REPORT_TYPES = [
  "CKR",
  "HGR",
  "ESR",
  "EPR",
  "EXR",
  "ISR",
  "LER",
  "PID",
  "PSR",
] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

/** The documents a project may issue: every one under PRINCE2, only the status pack otherwise. */
export function reportTypesFor(governanceMode: string): readonly ReportType[] {
  return governanceMode === "PRINCE2" ? REPORT_TYPES : ["PSR"];
}

export const RELEASE_STATES = ["Draft", "Final"] as const;
export type ReleaseState = (typeof RELEASE_STATES)[number];

export const APPROVAL_STATUSES = ["Pending", "Approved", "Rejected"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

/**
 * The largest body we will store. A save carries the whole body in one request, which the server
 * refuses over 1 MB, so this leaves room for the cover fields: a report that can be drafted can
 * also be saved.
 */
export const BODY_BYTE_BUDGET = 900 * 1024;

/** More lines than fit in the budget, so a long table is refused for its size, never its count. */
export const MAX_REPORT_LINES = 20_000;

const text = z.string().trim().max(2000);
const longText = z.string().max(BODY_BYTE_BUDGET);
const shortText = z.string().trim().max(255);
const itemName = z.string().trim().max(MAX_ITEM_NAME_LENGTH);

const optionalText = z
  .string()
  .trim()
  .max(255)
  .optional()
  .nullable()
  .transform((value) => (value === undefined || value === null || value === "" ? null : value));

const optionalLongText = z
  .string()
  .max(20000)
  .optional()
  .nullable()
  .transform((value) =>
    value === undefined || value === null || value.trim() === "" ? null : value,
  );

const optionalDate = z
  .string()
  .trim()
  .max(10)
  .optional()
  .nullable()
  .transform((value) => (value === undefined || value === null || value === "" ? null : value));

/** One product or work package, as the checkpoint and highlight tables list them. */
export const productLineSchema = z.strictObject({
  reference: shortText,
  name: itemName,
  status: shortText,
  notes: longText,
});
export type ProductLine = z.infer<typeof productLineSchema>;

/** One row of the review-of-products table both end reports carry. */
export const productReviewLineSchema = z.strictObject({
  name: itemName,
  qualityRecordsPlanned: z.number().int().min(0),
  qualityRecordsCompleted: z.number().int().min(0),
  approvalRecords: z.number().int().min(0),
  offSpecifications: z.number().int().min(0),
});
export type ProductReviewLine = z.infer<typeof productReviewLineSchema>;

/** One register entry quoted in a report: a risk, an issue or a request for change. */
export const registerLineSchema = z.strictObject({
  reference: shortText,
  description: longText,
  category: shortText,
  status: shortText,
  owner: shortText,
});
export type RegisterLine = z.infer<typeof registerLineSchema>;

/** One lesson, as the lessons report's significant-lessons table prints it. */
export const lessonLineSchema = z.strictObject({
  event: longText,
  effect: longText,
  causes: longText,
  earlyWarnings: longText,
  identifiedAsRisk: z.boolean(),
  recommendations: longText,
});
export type LessonLine = z.infer<typeof lessonLineSchema>;

/** One follow-on action recommendation, as both end reports summarise them. */
export const followOnLineSchema = z.strictObject({
  title: shortText,
  description: longText,
  owner: shortText,
  targetDate: optionalDate,
  status: shortText,
});
export type FollowOnLine = z.infer<typeof followOnLineSchema>;

/** One named role on the project board, as the PID's management team table lists them. */
export const roleLineSchema = z.strictObject({
  role: shortText,
  name: shortText,
  responsibilities: longText,
});
export type RoleLine = z.infer<typeof roleLineSchema>;

/**
 * One quality criterion from a template's advice block, with whether the author has confirmed the
 * document meets it. The gate before a report may be released as Final reads these.
 */
export const qualityCriterionSchema = z.strictObject({
  text: text,
  met: z.boolean(),
});
export type QualityCriterion = z.infer<typeof qualityCriterionSchema>;

/** The overview page every template carries before its body. */
export const reportOverviewSchema = z.strictObject({
  purpose: longText,
  contents: longText,
  derivedFrom: longText,
  qualityCriteria: z.array(qualityCriterionSchema).max(40),
});
export type ReportOverview = z.infer<typeof reportOverviewSchema>;

const base = {
  overview: reportOverviewSchema,
  /**
   * The prose sections the author wants printed from the top of a fresh page, by field key. The
   * contents list follows them in every output, because its numbers come from the same layout.
   */
  newPageBefore: z
    .array(z.string().regex(/^[a-zA-Z]{1,40}$/))
    .max(40)
    .optional(),
};

export const checkpointBodySchema = z.strictObject({
  ...base,
  reportType: z.literal("CKR"),
  periodNote: longText,
  followUps: longText,
  thisPeriodProducts: z.array(productLineSchema).max(MAX_REPORT_LINES),
  qualityManagement: longText,
  lessonsIdentified: longText,
  nextPeriodProducts: z.array(productLineSchema).max(MAX_REPORT_LINES),
  toleranceStatus: longText,
  issuesAndRisks: z.array(registerLineSchema).max(MAX_REPORT_LINES),
});

export const highlightBodySchema = z.strictObject({
  ...base,
  reportType: z.literal("HGR"),
  statusSummary: longText,
  thisPeriodWorkPackages: z.array(productLineSchema).max(MAX_REPORT_LINES),
  thisPeriodProducts: z.array(productLineSchema).max(MAX_REPORT_LINES),
  correctiveActionsUndertaken: longText,
  nextPeriodWorkPackages: z.array(productLineSchema).max(MAX_REPORT_LINES),
  nextPeriodProducts: z.array(productLineSchema).max(MAX_REPORT_LINES),
  correctiveActionsPlanned: longText,
  projectToleranceStatus: longText,
  stageToleranceStatus: longText,
  requestsForChange: z.array(registerLineSchema).max(MAX_REPORT_LINES),
  keyIssuesAndRisks: z.array(registerLineSchema).max(MAX_REPORT_LINES),
  lessonsNote: longText,
});

export const businessCaseReviewSchema = z.strictObject({
  benefitsAchieved: longText,
  residualBenefits: longText,
  expectedNetBenefits: longText,
  deviations: longText,
  aggregatedRiskExposure: longText,
});

export const endStageBodySchema = z.strictObject({
  ...base,
  reportType: z.literal("ESR"),
  managersReport: longText,
  businessCaseReview: businessCaseReviewSchema,
  projectObjectivesReview: longText,
  stageObjectivesReview: longText,
  teamPerformanceReview: longText,
  lessonsReport: longText,
  issuesAndRisks: z.array(registerLineSchema).max(MAX_REPORT_LINES),
  forecast: longText,
  reviewOfProducts: z.array(productReviewLineSchema).max(MAX_REPORT_LINES),
  phasedHandover: longText,
  followOnActions: z.array(followOnLineSchema).max(MAX_REPORT_LINES),
});

export const endProjectBodySchema = z.strictObject({
  ...base,
  reportType: z.literal("EPR"),
  managersReport: longText,
  businessCaseReview: businessCaseReviewSchema,
  projectObjectivesReview: longText,
  teamPerformanceReview: longText,
  lessonsReport: longText,
  issuesAndRisks: z.array(registerLineSchema).max(MAX_REPORT_LINES),
  reviewOfProducts: z.array(productReviewLineSchema).max(MAX_REPORT_LINES),
  projectProductHandover: longText,
  followOnActions: z.array(followOnLineSchema).max(MAX_REPORT_LINES),
});

export const exceptionBodySchema = z.strictObject({
  ...base,
  reportType: z.literal("EXR"),
  exceptionTitle: shortText,
  cause: longText,
  consequences: longText,
  options: longText,
  recommendation: longText,
  lessons: longText,
});

export const issueBodySchema = z.strictObject({
  ...base,
  reportType: z.literal("ISR"),
  issueReference: shortText,
  issueType: shortText,
  dateRaised: optionalDate,
  raisedBy: shortText,
  reportAuthor: shortText,
  issueDescription: longText,
  impactAnalysis: longText,
  recommendation: longText,
  priority: shortText,
  severity: shortText,
  decision: longText,
  decisionDate: optionalDate,
  approvedBy: shortText,
  closureDate: optionalDate,
});

export const lessonsBodySchema = z.strictObject({
  ...base,
  reportType: z.literal("LER"),
  executiveSummary: longText,
  overallReview: longText,
  reviewOfUsefulMeasures: longText,
  lessons: z.array(lessonLineSchema).max(MAX_REPORT_LINES),
});

export const pidBodySchema = z.strictObject({
  ...base,
  reportType: z.literal("PID"),
  projectDefinition: longText,
  businessCase: longText,
  projectApproach: longText,
  managementTeam: z.array(roleLineSchema).max(50),
  qualityApproach: longText,
  planSummary: longText,
  riskApproach: longText,
  changeApproach: longText,
  communicationApproach: longText,
  tailoring: longText,
});

const rag = z.enum(RAG_STATUSES).nullable();

/** A status pack: where the project stands, for the sponsor and, when shared, the client. */
export const statusPackBodySchema = z.strictObject({
  ...base,
  reportType: z.literal("PSR"),
  executiveSummary: longText,
  statusComment: longText,
  progressPct: z.number().min(0).max(100).nullable(),
  scheduleRag: rag,
  budgetRag: rag,
  scopeRag: rag,
  riskRag: rag,
  scheduleNotes: longText,
  financialNotes: longText,
  accomplishments: z.array(productLineSchema).max(MAX_REPORT_LINES),
  nextPeriodPlan: z.array(productLineSchema).max(MAX_REPORT_LINES),
  milestones: z.array(productLineSchema).max(MAX_REPORT_LINES),
  keyRisks: z.array(registerLineSchema).max(MAX_REPORT_LINES),
  decisionsRequired: longText,
});

/** The body of any one of the nine documents. */
export const reportBodySchema = z.discriminatedUnion("reportType", [
  checkpointBodySchema,
  highlightBodySchema,
  endStageBodySchema,
  endProjectBodySchema,
  exceptionBodySchema,
  issueBodySchema,
  lessonsBodySchema,
  pidBodySchema,
  statusPackBodySchema,
]);
export type ReportBody = z.infer<typeof reportBodySchema>;

/**
 * What a Final report freezes. The draft builder has already folded the registers into the body,
 * so freezing the body is freezing what the registers said: a signed document keeps reading the
 * way it read when it was signed, however the registers move afterwards.
 */
export const reportSnapshotSchema = z.strictObject({
  capturedAtUtc: z.string().min(1).max(40),
  body: reportBodySchema,
});
export type ReportSnapshot = z.infer<typeof reportSnapshotSchema>;

/** Parse a stored body, refusing one that grew past the budget. */
export function parseReportBody(json: string): ReportBody {
  if (Buffer.byteLength(json, "utf8") > BODY_BYTE_BUDGET) {
    throw new Error("The report content is too large to read");
  }
  return reportBodySchema.parse(JSON.parse(json));
}

/** Serialise a body, refusing one that grew past the budget. */
export function serialiseReportBody(body: ReportBody): string {
  if (Buffer.byteLength(JSON.stringify(body), "utf8") > BODY_BYTE_BUDGET) {
    throw new AppError("VALIDATION", messages.governance.reports.tooLarge);
  }
  return JSON.stringify(reportBodySchema.parse(body));
}

/** Parse a stored snapshot. A report that has none returns null. */
export function parseReportSnapshot(json: string | null): ReportSnapshot | null {
  if (json === null || json.trim() === "") return null;
  return reportSnapshotSchema.parse(JSON.parse(json));
}

const dateFromDb = z
  .union([z.string(), z.date()])
  .nullable()
  .optional()
  .transform((value) => {
    if (value === null || value === undefined) return null;
    return value instanceof Date ? value.toISOString().slice(0, 10) : value.slice(0, 10);
  });

const stampFromDb = z
  .union([z.string(), z.date()])
  .nullable()
  .optional()
  .transform((value) => {
    if (value === null || value === undefined) return null;
    return value instanceof Date ? value.toISOString() : value;
  });

const nameFromDb = z
  .string()
  .nullable()
  .optional()
  .transform((value) => (value === null || value === undefined || value === "" ? null : value));

/** A work package a report covers: its WBS item's id and name. */
export interface ReportWorkPackage {
  id: number;
  name: string;
}

/** The work packages a report covers, which the procs return as a JSON array (migration 126). */
const workPackagesFromDb = z
  .string()
  .nullable()
  .optional()
  .transform((json): ReportWorkPackage[] =>
    json === null || json === undefined || json.trim() === ""
      ? []
      : z.array(z.object({ id: z.number().int(), name: z.string() })).parse(JSON.parse(json)),
  );

/** One report as every list proc returns it, without its content. */
export const governanceReportRowSchema = z
  .object({
    ReportId: z.number().int(),
    ProjectId: z.number().int(),
    ReportType: z.enum(REPORT_TYPES),
    StageId: z.number().int().nullable(),
    StageName: nameFromDb,
    WorkPackagesJson: workPackagesFromDb,
    RiskIssueId: z.number().int().nullable(),
    RiskIssueDescription: nameFromDb,
    Title: z.string(),
    DocumentNumber: z.string(),
    VersionLabel: z.string(),
    ReleaseState: z.enum(RELEASE_STATES),
    OverallRag: z.enum(RAG_STATUSES).optional().default("Green"),
    VisibilityScope: visibilityScopeSchema.optional().default("Shared"),
    ReportDate: dateFromDb,
    PeriodStart: dateFromDb,
    PeriodEnd: dateFromDb,
    NextRevisionDate: dateFromDb,
    AuthorUserId: z.number().int(),
    AuthorName: z.string(),
    OwnerName: nameFromDb,
    OwnerPersonId: z.number().int().positive().nullable().optional(),
    ClientName: nameFromDb,
    DocumentLink: nameFromDb,
    FinalizedAtUtc: stampFromDb,
    FinalizedByUserId: z.number().int().nullable(),
    RowVer: z.union([z.number(), z.bigint(), z.string()]).transform((v) => Number(v)),
  })
  .transform((row) => ({
    reportId: row.ReportId,
    projectId: row.ProjectId,
    reportType: row.ReportType,
    stageId: row.StageId,
    stageName: row.StageName,
    workPackages: row.WorkPackagesJson,
    riskIssueId: row.RiskIssueId,
    riskIssueDescription: row.RiskIssueDescription,
    title: row.Title,
    documentNumber: row.DocumentNumber,
    versionLabel: row.VersionLabel,
    releaseState: row.ReleaseState,
    overallRag: row.OverallRag,
    visibilityScope: row.VisibilityScope,
    reportDate: row.ReportDate,
    periodStart: row.PeriodStart,
    periodEnd: row.PeriodEnd,
    nextRevisionDate: row.NextRevisionDate,
    authorUserId: row.AuthorUserId,
    authorName: row.AuthorName,
    ownerName: row.OwnerName,
    ownerPersonId: row.OwnerPersonId ?? null,
    clientName: row.ClientName,
    documentLink: row.DocumentLink,
    finalizedAtUtc: row.FinalizedAtUtc,
    finalizedByUserId: row.FinalizedByUserId,
    rowVer: row.RowVer,
  }));
export type GovernanceReport = z.infer<typeof governanceReportRowSchema>;

/** The detail row, which carries the content as well. */
export const governanceReportDetailRowSchema = z
  .object({
    ReportId: z.number().int(),
    ProjectId: z.number().int(),
    ProjectName: z.string(),
    ProjectCode: nameFromDb,
    ReportType: z.enum(REPORT_TYPES),
    StageId: z.number().int().nullable(),
    StageName: nameFromDb,
    WorkPackagesJson: workPackagesFromDb,
    RiskIssueId: z.number().int().nullable(),
    RiskIssueDescription: nameFromDb,
    Title: z.string(),
    DocumentNumber: z.string(),
    VersionLabel: z.string(),
    ReleaseState: z.enum(RELEASE_STATES),
    OverallRag: z.enum(RAG_STATUSES).optional().default("Green"),
    VisibilityScope: visibilityScopeSchema.optional().default("Shared"),
    ReportDate: dateFromDb,
    PeriodStart: dateFromDb,
    PeriodEnd: dateFromDb,
    NextRevisionDate: dateFromDb,
    AuthorUserId: z.number().int(),
    AuthorName: z.string(),
    OwnerName: nameFromDb,
    OwnerPersonId: z.number().int().positive().nullable().optional(),
    ClientName: nameFromDb,
    DocumentLink: nameFromDb,
    BodyJson: z.string(),
    SnapshotJson: z.string().nullable(),
    FinalizedAtUtc: stampFromDb,
    FinalizedByUserId: z.number().int().nullable(),
    RowVer: z.union([z.number(), z.bigint(), z.string()]).transform((v) => Number(v)),
  })
  .transform((row) => ({
    reportId: row.ReportId,
    projectId: row.ProjectId,
    projectName: row.ProjectName,
    projectCode: row.ProjectCode,
    reportType: row.ReportType,
    stageId: row.StageId,
    stageName: row.StageName,
    workPackages: row.WorkPackagesJson,
    riskIssueId: row.RiskIssueId,
    riskIssueDescription: row.RiskIssueDescription,
    title: row.Title,
    documentNumber: row.DocumentNumber,
    versionLabel: row.VersionLabel,
    releaseState: row.ReleaseState,
    overallRag: row.OverallRag,
    visibilityScope: row.VisibilityScope,
    reportDate: row.ReportDate,
    periodStart: row.PeriodStart,
    periodEnd: row.PeriodEnd,
    nextRevisionDate: row.NextRevisionDate,
    authorUserId: row.AuthorUserId,
    authorName: row.AuthorName,
    ownerName: row.OwnerName,
    ownerPersonId: row.OwnerPersonId ?? null,
    clientName: row.ClientName,
    documentLink: row.DocumentLink,
    body: parseReportBody(row.BodyJson),
    snapshot: parseReportSnapshot(row.SnapshotJson),
    finalizedAtUtc: row.FinalizedAtUtc,
    finalizedByUserId: row.FinalizedByUserId,
    rowVer: row.RowVer,
  }));
export type GovernanceReportDetail = z.infer<typeof governanceReportDetailRowSchema>;

export const reportRevisionRowSchema = z
  .object({
    RevisionId: z.number().int(),
    ReportId: z.number().int(),
    RevisionDate: dateFromDb,
    PreviousRevisionDate: dateFromDb,
    SummaryOfChanges: nameFromDb,
    ChangesMarked: nameFromDb,
    VersionLabel: z.string(),
    SortOrder: z.number().int(),
  })
  .transform((row) => ({
    revisionId: row.RevisionId,
    reportId: row.ReportId,
    revisionDate: row.RevisionDate,
    previousRevisionDate: row.PreviousRevisionDate,
    summaryOfChanges: row.SummaryOfChanges,
    changesMarked: row.ChangesMarked,
    versionLabel: row.VersionLabel,
    sortOrder: row.SortOrder,
  }));
export type ReportRevision = z.infer<typeof reportRevisionRowSchema>;

export const reportApprovalRowSchema = z
  .object({
    ApprovalId: z.number().int(),
    ReportId: z.number().int(),
    ApproverUserId: z.number().int().nullable(),
    Name: z.string(),
    Title: nameFromDb,
    SignatureText: nameFromDb,
    ApprovalStatus: z.enum(APPROVAL_STATUSES),
    DateOfIssue: dateFromDb,
    VersionLabel: nameFromDb,
    SortOrder: z.number().int(),
    PersonId: z.number().int().nullable(),
  })
  .transform((row) => ({
    approvalId: row.ApprovalId,
    reportId: row.ReportId,
    approverUserId: row.ApproverUserId,
    personId: row.PersonId,
    name: row.Name,
    title: row.Title,
    signatureText: row.SignatureText,
    approvalStatus: row.ApprovalStatus,
    dateOfIssue: row.DateOfIssue,
    versionLabel: row.VersionLabel,
    sortOrder: row.SortOrder,
  }));
export type ReportApproval = z.infer<typeof reportApprovalRowSchema>;

export const reportDistributionRowSchema = z
  .object({
    DistributionId: z.number().int(),
    ReportId: z.number().int(),
    StakeholderId: z.number().int().nullable(),
    Name: z.string(),
    Title: nameFromDb,
    DateOfIssue: dateFromDb,
    VersionLabel: nameFromDb,
    SortOrder: z.number().int(),
    PersonId: z.number().int().nullable(),
  })
  .transform((row) => ({
    distributionId: row.DistributionId,
    reportId: row.ReportId,
    stakeholderId: row.StakeholderId,
    personId: row.PersonId,
    name: row.Name,
    title: row.Title,
    dateOfIssue: row.DateOfIssue,
    versionLabel: row.VersionLabel,
    sortOrder: row.SortOrder,
  }));
export type ReportDistribution = z.infer<typeof reportDistributionRowSchema>;

/** One row of the portfolio hub's documents tab. */
export const portfolioReportRowSchema = z
  .object({
    ReportId: z.number().int(),
    ProjectId: z.number().int(),
    ProjectName: z.string(),
    ReportType: z.enum(REPORT_TYPES),
    Title: z.string(),
    DocumentNumber: z.string(),
    VersionLabel: z.string(),
    ReleaseState: z.enum(RELEASE_STATES),
    OverallRag: z.enum(RAG_STATUSES).optional().default("Green"),
    VisibilityScope: visibilityScopeSchema.optional().default("Shared"),
    ReportDate: dateFromDb,
    PeriodStart: dateFromDb,
    PeriodEnd: dateFromDb,
    AuthorUserId: z.number().int(),
    AuthorName: z.string(),
    FinalizedAtUtc: stampFromDb,
    AuthoredByMe: z.union([z.boolean(), z.number().int()]).transform(Boolean),
    PendingForMe: z.union([z.boolean(), z.number().int()]).transform(Boolean),
    PendingApprovals: z.number().int(),
    RecordedApprovals: z.number().int(),
  })
  .transform((row) => ({
    reportId: row.ReportId,
    projectId: row.ProjectId,
    projectName: row.ProjectName,
    reportType: row.ReportType,
    title: row.Title,
    documentNumber: row.DocumentNumber,
    versionLabel: row.VersionLabel,
    releaseState: row.ReleaseState,
    overallRag: row.OverallRag,
    visibilityScope: row.VisibilityScope,
    reportDate: row.ReportDate,
    periodStart: row.PeriodStart,
    periodEnd: row.PeriodEnd,
    authorUserId: row.AuthorUserId,
    authorName: row.AuthorName,
    finalizedAtUtc: row.FinalizedAtUtc,
    authoredByMe: row.AuthoredByMe,
    pendingForMe: row.PendingForMe,
    pendingApprovals: row.PendingApprovals,
    recordedApprovals: row.RecordedApprovals,
  }));
export type PortfolioReport = z.infer<typeof portfolioReportRowSchema>;

/** One row of the portfolio hub's stage health tab. */
export const portfolioStageHealthRowSchema = z
  .object({
    ProjectId: z.number().int(),
    ProjectName: z.string(),
    ProjectCode: nameFromDb,
    StageId: z.number().int().nullable(),
    StageNumber: z.number().int().nullable(),
    StageName: nameFromDb,
    StageStatus: nameFromDb,
    PlannedStart: dateFromDb,
    PlannedEnd: dateFromDb,
    ActualStart: dateFromDb,
    ActualEnd: dateFromDb,
    BaselineBudget: z.union([z.number(), z.string()]).nullable().optional(),
    TimePlusDays: z.number().int().nullable().optional(),
    TimeMinusDays: z.number().int().nullable().optional(),
    CostPlusPct: z.union([z.number(), z.string()]).nullable().optional(),
    CostMinusPct: z.union([z.number(), z.string()]).nullable().optional(),
    CostPlusAmount: z.union([z.number(), z.string()]).nullable().optional(),
    CostMinusAmount: z.union([z.number(), z.string()]).nullable().optional(),
    ManualStatus: nameFromDb,
    OpenExceptions: z.number().int(),
    StageCount: z.number().int(),
    LastReportType: z.string().nullable().optional(),
    LastReportDate: dateFromDb,
  })
  .transform((row) => ({
    projectId: row.ProjectId,
    projectName: row.ProjectName,
    projectCode: row.ProjectCode,
    stageId: row.StageId,
    stageNumber: row.StageNumber,
    stageName: row.StageName,
    stageStatus: row.StageStatus,
    plannedStart: row.PlannedStart,
    plannedEnd: row.PlannedEnd,
    actualStart: row.ActualStart,
    actualEnd: row.ActualEnd,
    baselineBudget:
      row.BaselineBudget === null || row.BaselineBudget === undefined
        ? null
        : Number(row.BaselineBudget),
    timePlusDays: row.TimePlusDays ?? null,
    timeMinusDays: row.TimeMinusDays ?? null,
    costPlusPct:
      row.CostPlusPct === null || row.CostPlusPct === undefined ? null : Number(row.CostPlusPct),
    costMinusPct:
      row.CostMinusPct === null || row.CostMinusPct === undefined ? null : Number(row.CostMinusPct),
    costPlusAmount:
      row.CostPlusAmount === null || row.CostPlusAmount === undefined
        ? null
        : Number(row.CostPlusAmount),
    costMinusAmount:
      row.CostMinusAmount === null || row.CostMinusAmount === undefined
        ? null
        : Number(row.CostMinusAmount),
    manualStatus: row.ManualStatus,
    openExceptions: row.OpenExceptions,
    stageCount: row.StageCount,
    lastReportType: row.LastReportType ?? null,
    lastReportDate: row.LastReportDate,
  }));
export type PortfolioStageHealth = z.infer<typeof portfolioStageHealthRowSchema>;

const isoDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "A date reads as YYYY-MM-DD");

const positiveId = z.number().int().positive();
/** The work packages a report covers, none or many, in the order picked; no id twice. */
const workPackageIds = z
  .array(positiveId)
  .max(200)
  .refine((ids) => new Set(ids).size === ids.length, "A work package is listed twice");
const optionalId = z
  .number()
  .int()
  .positive()
  .optional()
  .nullable()
  .transform((value) => value ?? null);

const periodRefinement = <T extends { periodStart: string | null; periodEnd: string | null }>(
  value: T,
  ctx: z.RefinementCtx,
) => {
  if (value.periodStart && value.periodEnd && value.periodEnd < value.periodStart) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["periodEnd"],
      message: "A reporting period cannot end before it starts",
    });
  }
};

export const createReportInput = z
  .object({
    projectId: positiveId,
    reportType: z.enum(REPORT_TYPES),
    title: z.string().trim().min(1).max(255),
    reportDate: isoDate,
    stageId: optionalId,
    workPackageIds: workPackageIds.default([]),
    riskIssueId: optionalId,
    periodStart: optionalDate,
    periodEnd: optionalDate,
    nextRevisionDate: optionalDate,
    ownerName: optionalText,
    ownerPersonId: optionalPersonId.optional(),
    clientName: optionalText,
    documentLink: optionalText,
    overallRag: z.enum(RAG_STATUSES).default("Green"),
    visibilityScope: visibilityScopeSchema.default("Shared"),
    body: reportBodySchema,
  })
  .superRefine(periodRefinement);
export type CreateReportParsed = z.output<typeof createReportInput>;

/**
 * Starting a report. The content is not here: the server builds the first draft from the
 * registers, so nothing a browser sends can decide what a document says it found.
 */
export const startReportInput = z
  .object({
    projectId: positiveId,
    reportType: z.enum(REPORT_TYPES),
    title: z.string().trim().min(1).max(255),
    reportDate: isoDate,
    stageId: optionalId,
    workPackageIds: workPackageIds.default([]),
    riskIssueId: optionalId,
    periodStart: optionalDate,
    periodEnd: optionalDate,
    ownerName: optionalText,
    ownerPersonId: optionalPersonId.optional(),
    clientName: optionalText,
    /** Left out, the report takes the project's health. */
    overallRag: z.enum(RAG_STATUSES).optional(),
    visibilityScope: visibilityScopeSchema.default("Shared"),
  })
  .superRefine(periodRefinement);
export type StartReportParsed = z.output<typeof startReportInput>;

export const updateReportInput = z
  .object({
    reportId: positiveId,
    rowVer: z.number().int(),
    title: z.string().trim().min(1).max(255),
    reportDate: isoDate,
    stageId: optionalId,
    /** Left out, the report keeps the work packages it has. */
    workPackageIds: workPackageIds.optional(),
    riskIssueId: optionalId,
    periodStart: optionalDate,
    periodEnd: optionalDate,
    nextRevisionDate: optionalDate,
    versionLabel: optionalText,
    ownerName: optionalText,
    ownerPersonId: optionalPersonId.optional(),
    clientName: optionalText,
    documentLink: optionalText,
    overallRag: z.enum(RAG_STATUSES).default("Green"),
    visibilityScope: visibilityScopeSchema.default("Shared"),
    body: reportBodySchema,
  })
  .superRefine(periodRefinement);
export type UpdateReportParsed = z.output<typeof updateReportInput>;

export const finalizeReportInput = z.object({
  reportId: positiveId,
  rowVer: z.number().int(),
  versionLabel: optionalText,
  summaryOfChanges: optionalLongText,
});
export type FinalizeReportParsed = z.output<typeof finalizeReportInput>;

export const setApprovalsInput = z.object({
  reportId: positiveId,
  approvals: z
    .array(
      z.object({
        approverUserId: optionalId,
        personId: optionalId,
        name: z.string().trim().min(1).max(255),
        title: optionalText,
        signatureText: optionalText,
        approvalStatus: z.enum(APPROVAL_STATUSES),
        dateOfIssue: optionalDate,
        versionLabel: optionalText,
      }),
    )
    .max(40),
});
export type SetApprovalsParsed = z.output<typeof setApprovalsInput>;

export const setDistributionInput = z.object({
  reportId: positiveId,
  recipients: z
    .array(
      z.object({
        stakeholderId: optionalId,
        personId: optionalId,
        name: z.string().trim().min(1).max(255),
        title: optionalText,
        dateOfIssue: optionalDate,
        versionLabel: optionalText,
      }),
    )
    .max(100),
});
export type SetDistributionParsed = z.output<typeof setDistributionInput>;

export const deleteReportInput = z.object({
  reportId: positiveId,
  rowVer: z.number().int(),
});
export type DeleteReportParsed = z.output<typeof deleteReportInput>;
