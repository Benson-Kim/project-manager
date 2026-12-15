import { z } from "zod";
import { visibilityScopeSchema } from "@/lib/visibility";
import { MAX_ROWS } from "@/modules/transfer/envelope";
import type { PayloadMigrations } from "@/modules/transfer/migrate";
import { PRODUCT_STATUSES, PRODUCT_TYPES } from "../schemas/product-description";
import { REPORT_TYPES } from "../schemas/report";
import { RAG_STATUSES } from "../schemas/stage-tolerance";

/**
 * 2: a report names its work packages as a list, workPackageUids, where 1 named one at most.
 * 3: a report carries its overall status and who may read it.
 * 4: the product register's descriptions travel too.
 */
export const GOVERNANCE_SCHEMA_VERSION = 4;

const uid = z.guid();
const day = z.iso.date();
const text = z.string().max(4000);
const longText = z.string().max(100_000);

/**
 * A reference a governance row makes to a row the file does not carry. The file names it by the key
 * that row keeps across a transfer; an import resolves it against the target project and nothing
 * else, so a key from another project resolves to nothing rather than reaching across.
 */
const outsideUid = uid.nullable();

const stageEntry = z.strictObject({
  uid,
  stageNumber: z.number().int().min(1).max(999),
  name: z.string().trim().min(1).max(200),
  stageKind: z.enum(["Initiation", "Delivery", "Closure"]),
  status: z.enum(["Planned", "Authorized", "In Progress", "In Exception", "Completed", "Closed"]),
  plannedStart: day.nullable(),
  plannedEnd: day.nullable(),
  actualStart: day.nullable(),
  actualEnd: day.nullable(),
  baselineBudget: z.number().nullable(),
  objectives: longText.nullable(),
});

const toleranceEntry = z.strictObject({
  uid,
  stageUid: uid.nullable(),
  deliverableUid: outsideUid,
  timePlusDays: z.number().int().nullable(),
  timeMinusDays: z.number().int().nullable(),
  costPlusPct: z.number().nullable(),
  costMinusPct: z.number().nullable(),
  costPlusAmount: z.number().nullable(),
  costMinusAmount: z.number().nullable(),
  scopeTolerance: text.nullable(),
  qualityTolerance: text.nullable(),
  riskTolerance: text.nullable(),
  benefitTolerance: text.nullable(),
  manualStatus: z.enum(["Green", "Amber", "Red"]).nullable(),
  statusNotes: longText.nullable(),
});

const qualityEntry = z.strictObject({
  uid,
  deliverableUid: uid,
  stageUid: uid.nullable(),
  qualityMethod: z.string().trim().min(1).max(150),
  qualityCriteria: longText.nullable(),
  plannedDate: day.nullable(),
  completedDate: day.nullable(),
  result: z.enum(["Planned", "In Review", "Passed", "Conditional", "Off-Spec"]),
  approvalDate: day.nullable(),
  approvalNotes: longText.nullable(),
});

/**
 * A product description names its product by the deliverable's key, which the work breakdown
 * carries across. Its owner and approver stay behind: a directory person exists only where they
 * were added.
 */
const productEntry = z.strictObject({
  uid,
  deliverableUid: uid,
  stageUid: uid.nullable(),
  productType: z.enum(PRODUCT_TYPES),
  qualityMethod: z.string().trim().max(150).nullable(),
  targetDate: day.nullable(),
  status: z.enum(PRODUCT_STATUSES),
  acceptanceCriteria: z.string().trim().min(1).max(4000),
});

const benefitEntry = z.strictObject({
  uid,
  title: z.string().trim().min(1).max(255),
  category: z.enum(["Financial", "Operational", "Strategic", "Compliance", "Social", "Other"]),
  baselineValue: text.nullable(),
  targetValue: text.nullable(),
  achievedToDate: text.nullable(),
  residualExpected: text.nullable(),
  netBenefitNotes: longText.nullable(),
  measurementMethod: longText.nullable(),
  nextReviewDate: day.nullable(),
  status: z.enum(["Planned", "In Progress", "Realized", "Partially Realized", "Not Realized"]),
});

const followOnEntry = z.strictObject({
  uid,
  stageUid: uid.nullable(),
  title: z.string().trim().min(1).max(255),
  description: longText.nullable(),
  assignedOwner: text.nullable(),
  targetDate: day.nullable(),
  status: z.enum(["Open", "Assigned", "Completed"]),
  handoverNotes: longText.nullable(),
});

const lessonEntry = z.strictObject({
  uid,
  stageUid: uid.nullable(),
  dateLogged: day,
  loggedBy: z.string().max(255),
  audience: z.enum(["Project", "User", "Supplier", "Corporate", "Programme"]),
  polarity: z.enum(["Positive", "Negative"]),
  eventText: longText,
  effectText: longText.nullable(),
  causesTrigger: longText.nullable(),
  earlyWarnings: longText.nullable(),
  identifiedAsRisk: z.boolean(),
  recommendations: longText,
  actionOwner: text.nullable(),
  actionStatus: z.enum(["Open", "In Progress", "Embedded", "Closed"]),
});

const revisionEntry = z.strictObject({
  revisionDate: day,
  previousRevisionDate: day.nullable(),
  summaryOfChanges: longText.nullable(),
  changesMarked: text.nullable(),
  versionLabel: z.string().max(20),
});

const approvalEntry = z.strictObject({
  name: z.string().max(255),
  title: text.nullable(),
  signatureText: text.nullable(),
  approvalStatus: z.enum(["Pending", "Approved", "Rejected"]),
  dateOfIssue: day.nullable(),
  versionLabel: z.string().max(20).nullable(),
});

const distributionEntry = z.strictObject({
  name: z.string().max(255),
  title: text.nullable(),
  dateOfIssue: day.nullable(),
  versionLabel: z.string().max(20).nullable(),
});

const reportEntry = z.strictObject({
  uid,
  reportType: z.enum(REPORT_TYPES),
  overallRag: z.enum(RAG_STATUSES),
  visibilityScope: visibilityScopeSchema,
  stageUid: uid.nullable(),
  /** Outside references, like outsideUid: each resolves against the target project alone. */
  workPackageUids: z.array(uid).max(200),
  title: z.string().trim().min(1).max(255),
  documentNumber: z.string().max(120),
  versionLabel: z.string().max(20),
  releaseState: z.enum(["Draft", "Final"]),
  reportDate: day,
  periodStart: day.nullable(),
  periodEnd: day.nullable(),
  nextRevisionDate: day.nullable(),
  authorName: z.string().max(255),
  ownerName: text.nullable(),
  clientName: text.nullable(),
  documentLink: z.string().max(500).nullable(),
  body: longText,
  snapshot: longText.nullable(),
  revisions: z.array(revisionEntry).max(200),
  approvals: z.array(approvalEntry).max(200),
  distributions: z.array(distributionEntry).max(200),
});

/**
 * What a governance file carries: the stages first, because every other register can hang from one,
 * then the registers that hang from them, then the reports with their cover tables nested inside.
 */
export const governancePayloadSchema = z.strictObject({
  stages: z.array(stageEntry).max(MAX_ROWS),
  tolerances: z.array(toleranceEntry).max(MAX_ROWS),
  qualityRecords: z.array(qualityEntry).max(MAX_ROWS),
  productDescriptions: z.array(productEntry).max(MAX_ROWS),
  benefits: z.array(benefitEntry).max(MAX_ROWS),
  followOnActions: z.array(followOnEntry).max(MAX_ROWS),
  lessons: z.array(lessonEntry).max(MAX_ROWS),
  reports: z.array(reportEntry).max(MAX_ROWS),
});

export type StageEntry = z.infer<typeof stageEntry>;
export type ToleranceEntry = z.infer<typeof toleranceEntry>;
export type QualityEntry = z.infer<typeof qualityEntry>;
export type ProductEntry = z.infer<typeof productEntry>;
export type BenefitEntry = z.infer<typeof benefitEntry>;
export type FollowOnEntry = z.infer<typeof followOnEntry>;
export type LessonEntry = z.infer<typeof lessonEntry>;
export type ReportEntry = z.infer<typeof reportEntry>;
export type GovernancePayload = z.infer<typeof governancePayloadSchema>;

/**
 * Runs one step over each report of an older file; anything malformed is left for the schema to
 * refuse.
 */
function eachReport(payload: unknown, step: (report: object) => object): unknown {
  if (typeof payload !== "object" || payload === null) return payload;
  const reports = (payload as { reports?: unknown }).reports;
  if (!Array.isArray(reports)) return payload;
  return {
    ...payload,
    reports: reports.map((report: unknown) =>
      typeof report === "object" && report !== null ? step(report) : report,
    ),
  };
}

/**
 * Older files brought forward. A version 1 report named at most one work package, deliverableUid;
 * it becomes the one entry of workPackageUids. A version 2 report predates its status and audience,
 * which read as the database defaults. A version 3 file predates the product register, so it
 * carries no descriptions.
 */
export const GOVERNANCE_PAYLOAD_MIGRATIONS: PayloadMigrations = {
  1: (payload) =>
    eachReport(payload, (report) => {
      const { deliverableUid, ...rest } = report as { deliverableUid?: unknown };
      return {
        ...rest,
        workPackageUids: typeof deliverableUid === "string" ? [deliverableUid] : [],
      };
    }),
  2: (payload) =>
    eachReport(payload, (report) => ({
      overallRag: "Green",
      visibilityScope: "Shared",
      ...report,
    })),
  3: (payload) =>
    typeof payload === "object" && payload !== null
      ? { productDescriptions: [], ...payload }
      : payload,
};
