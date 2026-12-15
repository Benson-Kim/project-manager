import { REPORT_GUIDES, qualityCriteriaFor } from "./quality-criteria";
import type {
  FollowOnLine,
  LessonLine,
  ProductLine,
  ProductReviewLine,
  RegisterLine,
  ReportBody,
  ReportOverview,
  ReportType,
  RoleLine,
} from "../schemas/report";

/**
 * The draft builders: pure functions that turn what the registers hold into the first draft of a
 * document, so an author starts from the project rather than from an empty form. Nothing here
 * reads the database — the repository gathers the rows and hands them in — which is what makes
 * every one of these testable without one.
 *
 * A builder never invents content. Where a register has nothing to say, the section comes back
 * empty and the author fills it in; that is the honest state, and the quality criteria checklist
 * is what stops an empty section reaching the board.
 */

/** A work breakdown item, as a report lists it. */
export interface SourceDeliverable {
  /** The top-level item it sits under, or its own id when it is one: its work package. */
  workPackageId: number;
  reference: string;
  name: string;
  status: string;
  notes: string;
  stageId: number | null;
  isWorkPackage: boolean;
  isMilestone: boolean;
  actualDate: string | null;
  deadline: string | null;
  /** Its product description, when the product register holds one (ADR-0094). */
  description?: SourceProductDescription | null;
}

/** What the product register says about a product: its status and the date it is due. */
export interface SourceProductDescription {
  status: string;
  targetDate: string | null;
}

/**
 * A report's WBS items narrowed to the work packages its author picked, and what sits under them.
 * A report that picked none covers the whole breakdown, as it always has.
 */
export function withinWorkPackages(
  deliverables: readonly SourceDeliverable[],
  workPackageIds: readonly number[],
): SourceDeliverable[] {
  if (workPackageIds.length === 0) return [...deliverables];
  const picked = new Set(workPackageIds);
  return deliverables.filter((item) => picked.has(item.workPackageId));
}

/** A risks and issues register entry. */
export interface SourceRegisterEntry {
  reference: string;
  description: string;
  category: string;
  status: string;
  owner: string;
  issueType: string | null;
  priority: string | null;
  severity: string | null;
  dateIdentified: string | null;
  raisedBy: string | null;
  reportAuthor: string | null;
  impactAnalysis: string | null;
  recommendation: string | null;
  decisionSummary: string | null;
  decisionDate: string | null;
  approvedBy: string | null;
  closureDate: string | null;
}

/** A row of the quality register's review-of-products roll-up. */
export interface SourceProductReview {
  name: string;
  qualityRecordsPlanned: number;
  qualityRecordsCompleted: number;
  approvalRecords: number;
  offSpecifications: number;
}

/** A benefit, as the business case review reads it. */
export interface SourceBenefit {
  title: string;
  category: string;
  status: string;
  baselineValue: string | null;
  targetValue: string | null;
  achievedToDate: string | null;
  residualExpected: string | null;
  netBenefitNotes: string | null;
}

/** A closure follow-on action. */
export interface SourceFollowOnAction {
  title: string;
  description: string | null;
  owner: string | null;
  targetDate: string | null;
  status: string;
}

/** A lesson from the log. */
export interface SourceLesson {
  event: string;
  effect: string | null;
  causes: string | null;
  earlyWarnings: string | null;
  identifiedAsRisk: boolean;
  recommendations: string;
}

/** A named role on the project board. */
export interface SourceRole {
  role: string;
  name: string;
  responsibilities: string;
}

/** The stage a report is scoped to, and its tolerance reading. */
export interface SourceStage {
  name: string;
  status: string;
  plannedStart: string | null;
  plannedEnd: string | null;
  actualStart: string | null;
  actualEnd: string | null;
  toleranceSummary: string | null;
}

/** The project's own words, for the reports that quote the business case. */
export interface SourceProject {
  name: string;
  mandate: string | null;
  problemStatement: string | null;
  projectScope: string | null;
  expectedBenefits: string | null;
  successMetrics: string | null;
  alternativeSolutions: string | null;
  keyDependencies: string | null;
  tailoringNotes: string | null;
}

/** Everything a builder may read. A caller supplies only what its report type needs. */
export interface ReportSources {
  project: SourceProject;
  stage: SourceStage | null;
  deliverables: readonly SourceDeliverable[];
  registerEntries: readonly SourceRegisterEntry[];
  productReviews: readonly SourceProductReview[];
  benefits: readonly SourceBenefit[];
  followOnActions: readonly SourceFollowOnAction[];
  lessons: readonly SourceLesson[];
  roles: readonly SourceRole[];
  /** The entry an issue report prints, where the report is scoped to one. */
  subjectEntry: SourceRegisterEntry | null;
  /** The reporting period, where the report covers one. */
  periodStart: string | null;
  periodEnd: string | null;
  /** The whole plan's percent done, as the plan rolls it up; null when there is no plan. */
  progressPct: number | null;
}

/** An empty set of sources, which is what a project with nothing in its registers gives. */
export function emptySources(projectName: string): ReportSources {
  return {
    project: {
      name: projectName,
      mandate: null,
      problemStatement: null,
      projectScope: null,
      expectedBenefits: null,
      successMetrics: null,
      alternativeSolutions: null,
      keyDependencies: null,
      tailoringNotes: null,
    },
    stage: null,
    deliverables: [],
    registerEntries: [],
    productReviews: [],
    benefits: [],
    followOnActions: [],
    lessons: [],
    roles: [],
    subjectEntry: null,
    periodStart: null,
    periodEnd: null,
    progressPct: null,
  };
}

function overviewFor(reportType: ReportType): ReportOverview {
  const guide = REPORT_GUIDES[reportType];
  return {
    purpose: guide.purpose,
    contents: guide.contents,
    derivedFrom: guide.derivedFrom,
    qualityCriteria: qualityCriteriaFor(reportType),
  };
}

const textOf = (value: string | null | undefined): string => value ?? "";

/**
 * A described product reports the register's status, with the target it is due by; anything
 * else reports the plan's status.
 */
function productStatus(item: SourceDeliverable): string {
  const description = item.description;
  if (!description) return item.status;
  return description.targetDate
    ? `${description.status} (target ${description.targetDate})`
    : description.status;
}

function toProductLine(item: SourceDeliverable): ProductLine {
  return {
    reference: item.reference,
    name: item.name,
    status: productStatus(item),
    notes: item.notes,
  };
}

function toRegisterLine(entry: SourceRegisterEntry): RegisterLine {
  return {
    reference: entry.reference,
    description: entry.description,
    category: entry.category,
    status: entry.status,
    owner: entry.owner,
  };
}

function toProductReviewLine(row: SourceProductReview): ProductReviewLine {
  return {
    name: row.name,
    qualityRecordsPlanned: row.qualityRecordsPlanned,
    qualityRecordsCompleted: row.qualityRecordsCompleted,
    approvalRecords: row.approvalRecords,
    offSpecifications: row.offSpecifications,
  };
}

function toFollowOnLine(action: SourceFollowOnAction): FollowOnLine {
  return {
    title: action.title,
    description: textOf(action.description),
    owner: textOf(action.owner),
    targetDate: action.targetDate,
    status: action.status,
  };
}

function toLessonLine(lesson: SourceLesson): LessonLine {
  return {
    event: lesson.event,
    effect: textOf(lesson.effect),
    causes: textOf(lesson.causes),
    earlyWarnings: textOf(lesson.earlyWarnings),
    identifiedAsRisk: lesson.identifiedAsRisk,
    recommendations: lesson.recommendations,
  };
}

function toRoleLine(role: SourceRole): RoleLine {
  return { role: role.role, name: role.name, responsibilities: role.responsibilities };
}

/** Whether an item's work falls inside the reporting period. */
function completedInPeriod(item: SourceDeliverable, sources: ReportSources): boolean {
  if (item.actualDate === null) return false;
  if (sources.periodStart && item.actualDate < sources.periodStart) return false;
  if (sources.periodEnd && item.actualDate > sources.periodEnd) return false;
  return true;
}

/**
 * Whether an item is still ahead: not finished, not approved in the product register, or due
 * after the period closes.
 */
function dueAfterPeriod(item: SourceDeliverable, sources: ReportSources): boolean {
  if (item.actualDate !== null) return false;
  if (item.description?.status === "Approved") return false;
  if (sources.periodEnd && item.deadline && item.deadline < sources.periodEnd) return true;
  return true;
}

const isIssue = (entry: SourceRegisterEntry): boolean =>
  entry.category.toLowerCase().includes("issue");

const isRequestForChange = (entry: SourceRegisterEntry): boolean =>
  (entry.issueType ?? "").toLowerCase().includes("change");

const isOpen = (entry: SourceRegisterEntry): boolean =>
  !["closed", "resolved", "rejected"].includes(entry.status.trim().toLowerCase());

function toleranceLine(stage: SourceStage | null): string {
  if (stage === null) return "";
  return stage.toleranceSummary ?? "";
}

function benefitsSummary(benefits: readonly SourceBenefit[]): string {
  if (benefits.length === 0) return "";
  return benefits
    .map((benefit) => {
      const achieved =
        benefit.achievedToDate === null ? "not yet measured" : `${benefit.achievedToDate}`;
      const target = benefit.targetValue === null ? "no target set" : `${benefit.targetValue}`;
      return `${benefit.title} (${benefit.category}, ${benefit.status}): achieved ${achieved} against a target of ${target}.`;
    })
    .join("\n");
}

function residualSummary(benefits: readonly SourceBenefit[]): string {
  const residual = benefits.filter((benefit) => benefit.residualExpected !== null);
  if (residual.length === 0) return "";
  return residual
    .map((benefit) => `${benefit.title}: ${benefit.residualExpected} still expected.`)
    .join("\n");
}

function netBenefitSummary(benefits: readonly SourceBenefit[]): string {
  return benefits
    .map((benefit) => benefit.netBenefitNotes)
    .filter((note): note is string => note !== null && note.trim() !== "")
    .join("\n");
}

function riskExposureSummary(entries: readonly SourceRegisterEntry[]): string {
  const openRisks = entries.filter((entry) => !isIssue(entry) && isOpen(entry));
  if (openRisks.length === 0) return "";
  const bySeverity = openRisks.filter((entry) => (entry.priority ?? "").toLowerCase() === "high");
  return `${openRisks.length} risks remain open, ${bySeverity.length} of them at high priority.`;
}

/** Build the first draft of a checkpoint report. */
export function buildCheckpointDraft(sources: ReportSources): ReportBody {
  const packages = sources.deliverables.filter((item) => item.isWorkPackage);
  return {
    reportType: "CKR",
    overview: overviewFor("CKR"),
    periodNote: "",
    followUps: "",
    thisPeriodProducts: packages
      .filter((item) => completedInPeriod(item, sources))
      .map(toProductLine),
    qualityManagement: "",
    lessonsIdentified: sources.lessons.map((lesson) => lesson.event).join("\n"),
    nextPeriodProducts: packages.filter((item) => dueAfterPeriod(item, sources)).map(toProductLine),
    toleranceStatus: toleranceLine(sources.stage),
    issuesAndRisks: sources.registerEntries.filter(isOpen).map(toRegisterLine),
  };
}

/** Build the first draft of a highlight report. */
export function buildHighlightDraft(sources: ReportSources): ReportBody {
  const packages = sources.deliverables.filter((item) => item.isWorkPackage);
  const products = sources.deliverables.filter((item) => !item.isWorkPackage);
  const open = sources.registerEntries.filter(isOpen);
  return {
    reportType: "HGR",
    overview: overviewFor("HGR"),
    statusSummary: "",
    thisPeriodWorkPackages: packages
      .filter((item) => completedInPeriod(item, sources))
      .map(toProductLine),
    thisPeriodProducts: products
      .filter((item) => completedInPeriod(item, sources))
      .map(toProductLine),
    correctiveActionsUndertaken: "",
    nextPeriodWorkPackages: packages
      .filter((item) => dueAfterPeriod(item, sources))
      .map(toProductLine),
    nextPeriodProducts: products.filter((item) => dueAfterPeriod(item, sources)).map(toProductLine),
    correctiveActionsPlanned: "",
    projectToleranceStatus: "",
    stageToleranceStatus: toleranceLine(sources.stage),
    requestsForChange: open.filter(isRequestForChange).map(toRegisterLine),
    keyIssuesAndRisks: open.filter((entry) => !isRequestForChange(entry)).map(toRegisterLine),
    lessonsNote: "",
  };
}

function businessCaseReview(sources: ReportSources) {
  return {
    benefitsAchieved: benefitsSummary(sources.benefits),
    residualBenefits: residualSummary(sources.benefits),
    expectedNetBenefits: netBenefitSummary(sources.benefits),
    deviations: "",
    aggregatedRiskExposure: riskExposureSummary(sources.registerEntries),
  };
}

/** Build the first draft of an end stage report. */
export function buildEndStageDraft(sources: ReportSources): ReportBody {
  return {
    reportType: "ESR",
    overview: overviewFor("ESR"),
    managersReport: "",
    businessCaseReview: businessCaseReview(sources),
    projectObjectivesReview: textOf(sources.project.successMetrics),
    stageObjectivesReview: "",
    teamPerformanceReview: "",
    lessonsReport: sources.lessons.map((lesson) => lesson.recommendations).join("\n"),
    issuesAndRisks: sources.registerEntries.filter(isOpen).map(toRegisterLine),
    forecast: "",
    reviewOfProducts: sources.productReviews.map(toProductReviewLine),
    phasedHandover: "",
    followOnActions: sources.followOnActions.map(toFollowOnLine),
  };
}

/** Build the first draft of an end project report. */
export function buildEndProjectDraft(sources: ReportSources): ReportBody {
  return {
    reportType: "EPR",
    overview: overviewFor("EPR"),
    managersReport: "",
    businessCaseReview: businessCaseReview(sources),
    projectObjectivesReview: textOf(sources.project.successMetrics),
    teamPerformanceReview: "",
    lessonsReport: sources.lessons.map((lesson) => lesson.recommendations).join("\n"),
    issuesAndRisks: sources.registerEntries.filter(isOpen).map(toRegisterLine),
    reviewOfProducts: sources.productReviews.map(toProductReviewLine),
    projectProductHandover: "",
    followOnActions: sources.followOnActions.map(toFollowOnLine),
  };
}

/** Build the first draft of an exception report. */
export function buildExceptionDraft(sources: ReportSources): ReportBody {
  return {
    reportType: "EXR",
    overview: overviewFor("EXR"),
    exceptionTitle:
      sources.stage === null ? "" : `${sources.stage.name} is forecast outside tolerance`,
    cause: "",
    consequences: "",
    options: "",
    recommendation: "",
    lessons: "",
  };
}

/** Build the first draft of an issue report from the register entry it is about. */
export function buildIssueDraft(sources: ReportSources): ReportBody {
  const entry = sources.subjectEntry;
  return {
    reportType: "ISR",
    overview: overviewFor("ISR"),
    issueReference: entry === null ? "" : entry.reference,
    issueType: entry === null ? "" : textOf(entry.issueType),
    dateRaised: entry === null ? null : entry.dateIdentified,
    raisedBy: entry === null ? "" : textOf(entry.raisedBy),
    reportAuthor: entry === null ? "" : textOf(entry.reportAuthor),
    issueDescription: entry === null ? "" : entry.description,
    impactAnalysis: entry === null ? "" : textOf(entry.impactAnalysis),
    recommendation: entry === null ? "" : textOf(entry.recommendation),
    priority: entry === null ? "" : textOf(entry.priority),
    severity: entry === null ? "" : textOf(entry.severity),
    decision: entry === null ? "" : textOf(entry.decisionSummary),
    decisionDate: entry === null ? null : entry.decisionDate,
    approvedBy: entry === null ? "" : textOf(entry.approvedBy),
    closureDate: entry === null ? null : entry.closureDate,
  };
}

/** Build the first draft of a lessons report. */
export function buildLessonsDraft(sources: ReportSources): ReportBody {
  return {
    reportType: "LER",
    overview: overviewFor("LER"),
    executiveSummary: "",
    overallReview: "",
    reviewOfUsefulMeasures: "",
    lessons: sources.lessons.map(toLessonLine),
  };
}

/** Build the first draft of the project initiation documentation. */
export function buildPidDraft(sources: ReportSources): ReportBody {
  const project = sources.project;
  return {
    reportType: "PID",
    overview: overviewFor("PID"),
    projectDefinition: [textOf(project.problemStatement), textOf(project.projectScope)]
      .filter((part) => part !== "")
      .join("\n\n"),
    businessCase: [
      textOf(project.mandate),
      textOf(project.expectedBenefits),
      textOf(project.alternativeSolutions),
    ]
      .filter((part) => part !== "")
      .join("\n\n"),
    projectApproach: "",
    managementTeam: sources.roles.map(toRoleLine),
    qualityApproach: "",
    planSummary: textOf(project.keyDependencies),
    riskApproach: "",
    changeApproach: "",
    communicationApproach: "",
    tailoring: textOf(project.tailoringNotes),
  };
}

/** Build the first draft of a status pack. The statuses stay unset until the author judges them. */
export function buildStatusPackDraft(sources: ReportSources): ReportBody {
  const open = sources.registerEntries.filter(isOpen);
  return {
    reportType: "PSR",
    overview: overviewFor("PSR"),
    executiveSummary: "",
    statusComment: "",
    progressPct: sources.progressPct,
    scheduleRag: null,
    budgetRag: null,
    scopeRag: null,
    riskRag: null,
    scheduleNotes: "",
    financialNotes: "",
    accomplishments: sources.deliverables
      .filter((item) => completedInPeriod(item, sources))
      .map(toProductLine),
    nextPeriodPlan: sources.deliverables
      .filter((item) => dueAfterPeriod(item, sources))
      .map(toProductLine),
    milestones: sources.deliverables.filter((item) => item.isMilestone).map(toProductLine),
    keyRisks: open.filter((entry) => !isRequestForChange(entry)).map(toRegisterLine),
    decisionsRequired: "",
  };
}

/** Build the first draft of whichever document was asked for. */
export function buildReportDraftFromRegisters(
  reportType: ReportType,
  sources: ReportSources,
): ReportBody {
  switch (reportType) {
    case "CKR":
      return buildCheckpointDraft(sources);
    case "HGR":
      return buildHighlightDraft(sources);
    case "ESR":
      return buildEndStageDraft(sources);
    case "EPR":
      return buildEndProjectDraft(sources);
    case "EXR":
      return buildExceptionDraft(sources);
    case "ISR":
      return buildIssueDraft(sources);
    case "LER":
      return buildLessonsDraft(sources);
    case "PID":
      return buildPidDraft(sources);
    case "PSR":
      return buildStatusPackDraft(sources);
  }
}
