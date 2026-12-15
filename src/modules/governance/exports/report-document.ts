import { REPORT_GUIDES } from "../domain/quality-criteria";
import type { GovernanceSettings } from "../schemas/settings";
import type {
  GovernanceReportDetail,
  ProductLine,
  ReportApproval,
  ReportBody,
  ReportDistribution,
  ReportRevision,
} from "../schemas/report";

/**
 * One description of a finished document, rendered once and printed three ways. The Word writer,
 * the PDF writer and the print page all walk the same block list, so the three outputs of a
 * report say the same thing in the same order — which is the only way a board that reads the PDF
 * and a board that reads the Word file can be reading the same document.
 *
 * Nothing here carries an organisation's house style: the prefix, the link base and the footer
 * notice are the workspace's own settings, and their defaults are neutral.
 */

/** One line of the contents list: a section, how deep it sits, and what it points at. */
export interface ContentsEntry {
  text: string;
  /** How deep it sits in the contents: 1 for the document's top rank, then 2 and 3. */
  level: 1 | 2 | 3;
  anchor: string;
}

export type DocumentBlock =
  | { kind: "title"; text: string }
  | { kind: "heading"; level: 1 | 2 | 3; text: string; anchor?: string }
  | { kind: "contents"; heading: string; entries: ContentsEntry[] }
  | { kind: "paragraph"; text: string; muted?: boolean }
  | { kind: "fields"; caption?: string; entries: [string, string][] }
  | { kind: "table"; caption?: string; head: string[]; rows: string[][]; widths: number[] }
  | { kind: "pageBreak" };

/** What a built document is: its blocks, and the few strings its header and footer carry. */
export interface ReportDocument {
  title: string;
  documentNumber: string;
  headerText: string;
  footerText: string;
  author: string;
  blocks: DocumentBlock[];
}

/**
 * The name a section is pointed at by. It has to serve three readers at once: an HTML id, a Word
 * bookmark (letters, digits and underscores, beginning with a letter) and the anchor the PDF
 * index is built from, so one spelling is used everywhere and the position keeps it unique.
 */
function anchorFor(text: string, position: number): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 28);
  return `s${position}_${slug === "" ? "section" : slug}`;
}

/**
 * Give every heading of a built document something to be pointed at, and return the list of them
 * in the order they are printed: every rank, as a word processor's contents lists them.
 */
function indexSections(blocks: DocumentBlock[]): ContentsEntry[] {
  const found: { text: string; level: 1 | 2 | 3; anchor: string }[] = [];
  blocks.forEach((block, position) => {
    if (block.kind !== "heading") return;
    const anchor = anchorFor(block.text, position);
    block.anchor = anchor;
    found.push({ text: block.text, level: block.level, anchor });
  });
  // Depth counts from the highest rank the document uses, so a document with no first-rank
  // heading is not indented throughout.
  const top = found.reduce((lowest, entry) => Math.min(lowest, entry.level), 3);
  return found.map((entry) => ({
    ...entry,
    level: Math.min(3, entry.level - top + 1) as 1 | 2 | 3,
  }));
}

const DASH = "—";
const show = (value: string | null | undefined): string =>
  value === null || value === undefined || value.trim() === "" ? DASH : value;

const yesNo = (value: boolean): string => (value ? "Yes" : "No");

function section(blocks: DocumentBlock[], heading: string, text: string, freshPage = false): void {
  // A break straight after another would print an empty page.
  if (freshPage && blocks.length > 0 && blocks[blocks.length - 1]!.kind !== "pageBreak") {
    blocks.push({ kind: "pageBreak" });
  }
  blocks.push({ kind: "heading", level: 2, text: heading });
  blocks.push(
    text.trim() === ""
      ? { kind: "paragraph", text: "Not recorded.", muted: true }
      : { kind: "paragraph", text },
  );
}

function tableSection(
  blocks: DocumentBlock[],
  heading: string,
  head: string[],
  rows: string[][],
  widths: number[],
): void {
  blocks.push({ kind: "heading", level: 2, text: heading });
  if (rows.length === 0) {
    blocks.push({ kind: "paragraph", text: "Nothing to report.", muted: true });
    return;
  }
  blocks.push({ kind: "table", head, rows, widths });
}

/** The document link a report carries, built from the workspace's own base where it has one. */
export function documentLinkFor(
  report: GovernanceReportDetail,
  settings: GovernanceSettings,
): string {
  if (report.documentLink !== null && report.documentLink.trim() !== "") return report.documentLink;
  const base = settings.documentLinkBase.trim();
  if (base === "") return "";
  const separator = base.endsWith("/") ? "" : "/";
  return `${base}${separator}${report.documentNumber}`;
}

/** The cover block all eight documents share, in the order the templates set it out. */
function coverBlocks(
  report: GovernanceReportDetail,
  settings: GovernanceSettings,
  revisions: readonly ReportRevision[],
  approvals: readonly ReportApproval[],
  distribution: readonly ReportDistribution[],
): DocumentBlock[] {
  const guide = REPORT_GUIDES[report.reportType];
  const blocks: DocumentBlock[] = [
    { kind: "title", text: report.title },
    { kind: "paragraph", text: `${guide.name} — ${report.projectName}` },
    {
      kind: "fields",
      entries: [
        ["Project", report.projectName],
        ["Date", show(report.reportDate)],
        ["Release", report.releaseState],
        ["Overall status", report.overallRag],
        ["Version", report.versionLabel],
        ["Author", report.authorName],
        ["Owner", show(report.ownerName)],
        ["Client", show(report.clientName)],
        ["Document number", report.documentNumber],
        ["Document link", show(documentLinkFor(report, settings))],
      ],
    },
  ];

  const notice = settings.reportFooterNotice.trim();
  if (notice !== "") blocks.push({ kind: "paragraph", text: notice, muted: true });

  blocks.push({ kind: "heading", level: 2, text: "Revision history" });
  blocks.push(
    revisions.length === 0
      ? { kind: "paragraph", text: "No revisions recorded.", muted: true }
      : {
          kind: "table",
          head: [
            "Revision date",
            "Previous revision",
            "Summary of changes",
            "Changes marked",
            "Version",
          ],
          rows: revisions.map((revision) => [
            show(revision.revisionDate),
            show(revision.previousRevisionDate),
            show(revision.summaryOfChanges),
            show(revision.changesMarked),
            revision.versionLabel,
          ]),
          widths: [1500, 1500, 3326, 1400, 1300],
        },
  );

  blocks.push({ kind: "heading", level: 2, text: "Approvals" });
  blocks.push(
    approvals.length === 0
      ? { kind: "paragraph", text: "No approvers recorded.", muted: true }
      : {
          kind: "table",
          head: ["Name", "Signature", "Title", "Date of issue", "Version", "Status"],
          rows: approvals.map((approval) => [
            approval.name,
            show(approval.signatureText),
            show(approval.title),
            show(approval.dateOfIssue),
            show(approval.versionLabel),
            approval.approvalStatus,
          ]),
          widths: [2000, 1600, 1800, 1400, 1100, 1126],
        },
  );

  blocks.push({ kind: "heading", level: 2, text: "Distribution" });
  blocks.push(
    distribution.length === 0
      ? { kind: "paragraph", text: "No distribution list recorded.", muted: true }
      : {
          kind: "table",
          head: ["Name", "Title", "Date of issue", "Version"],
          rows: distribution.map((recipient) => [
            recipient.name,
            show(recipient.title),
            show(recipient.dateOfIssue),
            show(recipient.versionLabel),
          ]),
          widths: [3000, 3000, 1600, 1426],
        },
  );

  const body = report.snapshot?.body ?? report.body;
  blocks.push({ kind: "heading", level: 2, text: "Overview" });
  blocks.push({ kind: "paragraph", text: body.overview.purpose });
  blocks.push({ kind: "heading", level: 3, text: "Contents" });
  blocks.push({ kind: "paragraph", text: body.overview.contents });
  blocks.push({ kind: "heading", level: 3, text: "Derived from" });
  blocks.push({ kind: "paragraph", text: body.overview.derivedFrom });
  if (body.overview.qualityCriteria.length > 0) {
    blocks.push({ kind: "heading", level: 3, text: "Quality criteria" });
    blocks.push({
      kind: "table",
      head: ["Criterion", "Met"],
      rows: body.overview.qualityCriteria.map((criterion) => [
        criterion.text,
        yesNo(criterion.met),
      ]),
      widths: [7826, 1200],
    });
  }

  blocks.push({ kind: "pageBreak" });
  return blocks;
}

const PRODUCT_HEAD = ["Reference", "Name", "Status", "Notes"];
const PRODUCT_WIDTHS = [1500, 2600, 1600, 3326];
const REGISTER_HEAD = ["Reference", "Description", "Category", "Status", "Owner"];
const REGISTER_WIDTHS = [1300, 3426, 1500, 1400, 1400];

/** The body of one document, by its type. */
function bodyBlocks(body: ReportBody): DocumentBlock[] {
  const blocks: DocumentBlock[] = [];
  const breaks = new Set(body.newPageBefore ?? []);
  switch (body.reportType) {
    case "CKR": {
      section(blocks, "Period covered", body.periodNote, breaks.has("periodNote"));
      section(blocks, "Follow-ups from previous reports", body.followUps, breaks.has("followUps"));
      tableSection(
        blocks,
        "This reporting period",
        PRODUCT_HEAD,
        body.thisPeriodProducts.map((line) => [line.reference, line.name, line.status, line.notes]),
        PRODUCT_WIDTHS,
      );
      section(
        blocks,
        "Quality management",
        body.qualityManagement,
        breaks.has("qualityManagement"),
      );
      section(
        blocks,
        "Lessons identified",
        body.lessonsIdentified,
        breaks.has("lessonsIdentified"),
      );
      tableSection(
        blocks,
        "Next reporting period",
        PRODUCT_HEAD,
        body.nextPeriodProducts.map((line) => [line.reference, line.name, line.status, line.notes]),
        PRODUCT_WIDTHS,
      );
      section(
        blocks,
        "Work package tolerance status",
        body.toleranceStatus,
        breaks.has("toleranceStatus"),
      );
      tableSection(
        blocks,
        "Issues and risks",
        REGISTER_HEAD,
        body.issuesAndRisks.map((line) => [
          line.reference,
          line.description,
          line.category,
          line.status,
          line.owner,
        ]),
        REGISTER_WIDTHS,
      );
      break;
    }
    case "HGR": {
      section(blocks, "Status summary", body.statusSummary, breaks.has("statusSummary"));
      tableSection(
        blocks,
        "This reporting period: work packages",
        PRODUCT_HEAD,
        body.thisPeriodWorkPackages.map((l) => [l.reference, l.name, l.status, l.notes]),
        PRODUCT_WIDTHS,
      );
      tableSection(
        blocks,
        "This reporting period: products",
        PRODUCT_HEAD,
        body.thisPeriodProducts.map((l) => [l.reference, l.name, l.status, l.notes]),
        PRODUCT_WIDTHS,
      );
      section(
        blocks,
        "Corrective actions undertaken",
        body.correctiveActionsUndertaken,
        breaks.has("correctiveActionsUndertaken"),
      );
      tableSection(
        blocks,
        "Next reporting period: work packages",
        PRODUCT_HEAD,
        body.nextPeriodWorkPackages.map((l) => [l.reference, l.name, l.status, l.notes]),
        PRODUCT_WIDTHS,
      );
      tableSection(
        blocks,
        "Next reporting period: products",
        PRODUCT_HEAD,
        body.nextPeriodProducts.map((l) => [l.reference, l.name, l.status, l.notes]),
        PRODUCT_WIDTHS,
      );
      section(
        blocks,
        "Corrective actions planned",
        body.correctiveActionsPlanned,
        breaks.has("correctiveActionsPlanned"),
      );
      section(
        blocks,
        "Project tolerance status",
        body.projectToleranceStatus,
        breaks.has("projectToleranceStatus"),
      );
      section(
        blocks,
        "Stage tolerance status",
        body.stageToleranceStatus,
        breaks.has("stageToleranceStatus"),
      );
      tableSection(
        blocks,
        "Requests for change",
        REGISTER_HEAD,
        body.requestsForChange.map((l) => [
          l.reference,
          l.description,
          l.category,
          l.status,
          l.owner,
        ]),
        REGISTER_WIDTHS,
      );
      tableSection(
        blocks,
        "Key issues and risks",
        REGISTER_HEAD,
        body.keyIssuesAndRisks.map((l) => [
          l.reference,
          l.description,
          l.category,
          l.status,
          l.owner,
        ]),
        REGISTER_WIDTHS,
      );
      section(blocks, "Lessons", body.lessonsNote, breaks.has("lessonsNote"));
      break;
    }
    case "ESR":
    case "EPR": {
      section(
        blocks,
        "Project manager's report",
        body.managersReport,
        breaks.has("managersReport"),
      );
      blocks.push({ kind: "heading", level: 2, text: "Review of the business case" });
      blocks.push({
        kind: "fields",
        entries: [
          ["Benefits achieved", show(body.businessCaseReview.benefitsAchieved)],
          ["Residual benefits", show(body.businessCaseReview.residualBenefits)],
          ["Expected net benefits", show(body.businessCaseReview.expectedNetBenefits)],
          ["Deviations", show(body.businessCaseReview.deviations)],
          ["Aggregated risk exposure", show(body.businessCaseReview.aggregatedRiskExposure)],
        ],
      });
      section(
        blocks,
        "Review of project objectives",
        body.projectObjectivesReview,
        breaks.has("projectObjectivesReview"),
      );
      if (body.reportType === "ESR") {
        section(
          blocks,
          "Review of stage objectives",
          body.stageObjectivesReview,
          breaks.has("stageObjectivesReview"),
        );
      }
      section(
        blocks,
        "Review of team performance",
        body.teamPerformanceReview,
        breaks.has("teamPerformanceReview"),
      );
      section(blocks, "Lessons report", body.lessonsReport, breaks.has("lessonsReport"));
      tableSection(
        blocks,
        "Issues and risks",
        REGISTER_HEAD,
        body.issuesAndRisks.map((l) => [l.reference, l.description, l.category, l.status, l.owner]),
        REGISTER_WIDTHS,
      );
      if (body.reportType === "ESR")
        section(blocks, "Forecast", body.forecast, breaks.has("forecast"));
      tableSection(
        blocks,
        "Review of products",
        ["Product", "Quality checks planned", "Completed", "Approvals", "Off-specifications"],
        body.reviewOfProducts.map((row) => [
          row.name,
          String(row.qualityRecordsPlanned),
          String(row.qualityRecordsCompleted),
          String(row.approvalRecords),
          String(row.offSpecifications),
        ]),
        [3026, 1700, 1400, 1400, 1500],
      );
      section(
        blocks,
        body.reportType === "ESR" ? "Phased handover" : "Project product handover",
        body.reportType === "ESR" ? body.phasedHandover : body.projectProductHandover,
        breaks.has(body.reportType === "ESR" ? "phasedHandover" : "projectProductHandover"),
      );
      tableSection(
        blocks,
        "Follow-on action recommendations",
        ["Action", "Description", "Owner", "Target date", "Status"],
        body.followOnActions.map((action) => [
          action.title,
          action.description,
          action.owner,
          show(action.targetDate),
          action.status,
        ]),
        [2000, 3026, 1600, 1200, 1200],
      );
      break;
    }
    case "EXR": {
      section(blocks, "Exception", body.exceptionTitle, breaks.has("exceptionTitle"));
      section(blocks, "Cause", body.cause, breaks.has("cause"));
      section(blocks, "Consequences", body.consequences, breaks.has("consequences"));
      section(blocks, "Options", body.options, breaks.has("options"));
      section(blocks, "Recommendation", body.recommendation, breaks.has("recommendation"));
      section(blocks, "Lessons", body.lessons, breaks.has("lessons"));
      break;
    }
    case "ISR": {
      blocks.push({ kind: "heading", level: 2, text: "Issue" });
      blocks.push({
        kind: "fields",
        entries: [
          ["Issue reference", show(body.issueReference)],
          ["Issue type", show(body.issueType)],
          ["Date raised", show(body.dateRaised)],
          ["Raised by", show(body.raisedBy)],
          ["Report author", show(body.reportAuthor)],
          ["Priority", show(body.priority)],
          ["Severity", show(body.severity)],
        ],
      });
      section(blocks, "Issue description", body.issueDescription, breaks.has("issueDescription"));
      section(blocks, "Impact analysis", body.impactAnalysis, breaks.has("impactAnalysis"));
      section(blocks, "Recommendation", body.recommendation, breaks.has("recommendation"));
      blocks.push({ kind: "heading", level: 2, text: "Decision" });
      blocks.push({
        kind: "fields",
        entries: [
          ["Decision", show(body.decision)],
          ["Decision date", show(body.decisionDate)],
          ["Approved by", show(body.approvedBy)],
          ["Closure date", show(body.closureDate)],
        ],
      });
      break;
    }
    case "LER": {
      section(blocks, "Executive summary", body.executiveSummary, breaks.has("executiveSummary"));
      section(blocks, "Overall review", body.overallReview, breaks.has("overallReview"));
      section(
        blocks,
        "Review of useful measures",
        body.reviewOfUsefulMeasures,
        breaks.has("reviewOfUsefulMeasures"),
      );
      tableSection(
        blocks,
        "Significant lessons",
        [
          "Event",
          "Effect",
          "Causes or trigger",
          "Early warnings",
          "Seen as a risk",
          "Recommendations",
        ],
        body.lessons.map((lesson) => [
          lesson.event,
          lesson.effect,
          lesson.causes,
          lesson.earlyWarnings,
          yesNo(lesson.identifiedAsRisk),
          lesson.recommendations,
        ]),
        [1800, 1500, 1500, 1400, 900, 1926],
      );
      break;
    }
    case "PID": {
      section(
        blocks,
        "Project definition",
        body.projectDefinition,
        breaks.has("projectDefinition"),
      );
      section(blocks, "Business case", body.businessCase, breaks.has("businessCase"));
      section(blocks, "Project approach", body.projectApproach, breaks.has("projectApproach"));
      tableSection(
        blocks,
        "Project management team",
        ["Role", "Name", "Responsibilities"],
        body.managementTeam.map((role) => [role.role, role.name, role.responsibilities]),
        [2200, 2400, 4426],
      );
      section(
        blocks,
        "Quality management approach",
        body.qualityApproach,
        breaks.has("qualityApproach"),
      );
      section(blocks, "Plan summary", body.planSummary, breaks.has("planSummary"));
      section(blocks, "Risk management approach", body.riskApproach, breaks.has("riskApproach"));
      section(blocks, "Change control approach", body.changeApproach, breaks.has("changeApproach"));
      section(
        blocks,
        "Communication management approach",
        body.communicationApproach,
        breaks.has("communicationApproach"),
      );
      section(blocks, "Tailoring", body.tailoring, breaks.has("tailoring"));
      break;
    }
    case "PSR": {
      section(blocks, "Executive summary", body.executiveSummary);
      blocks.push({ kind: "heading", level: 2, text: "Status by area" });
      blocks.push({
        kind: "fields",
        entries: [
          ["Progress", body.progressPct === null ? DASH : `${body.progressPct}%`],
          ["Schedule", show(body.scheduleRag)],
          ["Budget", show(body.budgetRag)],
          ["Scope", show(body.scopeRag)],
          ["Risk", show(body.riskRag)],
        ],
      });
      section(blocks, "Status comment", body.statusComment);
      section(blocks, "Schedule", body.scheduleNotes);
      section(blocks, "Finances", body.financialNotes);
      const product = (line: ProductLine) => [line.reference, line.name, line.status, line.notes];
      tableSection(
        blocks,
        "Done this period",
        PRODUCT_HEAD,
        body.accomplishments.map(product),
        PRODUCT_WIDTHS,
      );
      tableSection(
        blocks,
        "Planned next",
        PRODUCT_HEAD,
        body.nextPeriodPlan.map(product),
        PRODUCT_WIDTHS,
      );
      tableSection(
        blocks,
        "Milestones",
        PRODUCT_HEAD,
        body.milestones.map(product),
        PRODUCT_WIDTHS,
      );
      tableSection(
        blocks,
        "Key risks and issues",
        REGISTER_HEAD,
        body.keyRisks.map((line) => [
          line.reference,
          line.description,
          line.category,
          line.status,
          line.owner,
        ]),
        REGISTER_WIDTHS,
      );
      section(blocks, "Decisions needed", body.decisionsRequired);
      break;
    }
  }
  return blocks;
}

/** Build the whole document: the shared cover block, then the body of its own type. */
export function buildReportDocument(
  report: GovernanceReportDetail,
  settings: GovernanceSettings,
  revisions: readonly ReportRevision[],
  approvals: readonly ReportApproval[],
  distribution: readonly ReportDistribution[],
): ReportDocument {
  const body = report.snapshot?.body ?? report.body;
  const guide = REPORT_GUIDES[report.reportType];
  const cover = coverBlocks(report, settings, revisions, approvals, distribution);
  const rest = bodyBlocks(body);
  const entries = indexSections([...cover, ...rest]);
  return {
    title: report.title,
    documentNumber: report.documentNumber,
    headerText: `${report.projectName} — ${guide.name}`,
    footerText: `${report.documentNumber} — ${report.releaseState} ${report.versionLabel}`,
    author: report.authorName,
    blocks: [
      ...cover,
      { kind: "contents", heading: "Table of contents", entries },
      { kind: "pageBreak" },
      ...rest,
    ],
  };
}
