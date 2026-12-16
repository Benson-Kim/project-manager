import { z } from "zod";
import { execProcSets, execProcTx, type DbTransaction, type ProcParams } from "@/lib/db";
import { rowVerSchema } from "@/lib/schemas/row-ver";
import { defineTransfer } from "@/lib/transfer/registry";
import { visibilityScopeSchema } from "@/lib/visibility";
import { PRODUCT_STATUSES, PRODUCT_TYPES } from "../schemas/product-description";
import { REPORT_TYPES } from "../schemas/report";
import { RAG_STATUSES } from "../schemas/stage-tolerance";
import {
  GOVERNANCE_PAYLOAD_MIGRATIONS,
  GOVERNANCE_SCHEMA_VERSION,
  governancePayloadSchema,
  type BenefitEntry,
  type FollowOnEntry,
  type GovernancePayload,
  type LessonEntry,
  type ProductEntry,
  type QualityEntry,
  type ReportEntry,
  type StageEntry,
  type ToleranceEntry,
} from "./payload";
import {
  planGovernance,
  type GovernanceLocal,
  type GovernanceOp,
  type GovernancePlan,
  type LocalGovernanceRow,
} from "./planner";

const uid = z.string();
const optionalUid = z.string().nullable();
const date = z.coerce.date().nullable();
const money = z.coerce.number().nullable();
const whole = z.coerce.number().int().nullable();
const line = z.string().nullable();

const common = { IsDeleted: z.boolean(), UpdatedAtUtc: z.coerce.date(), RowVer: rowVerSchema };

const stageRow = z.object({
  StageId: z.number().int(),
  ExportUid: uid,
  StageNumber: z.coerce.number().int(),
  Name: z.string(),
  StageKind: z.enum(["Initiation", "Delivery", "Closure"]),
  Status: z.enum(["Planned", "Authorized", "In Progress", "In Exception", "Completed", "Closed"]),
  PlannedStart: date,
  PlannedEnd: date,
  ActualStart: date,
  ActualEnd: date,
  BaselineBudget: money,
  Objectives: line,
  ...common,
});

const toleranceRow = z.object({
  ToleranceId: z.number().int(),
  ExportUid: uid,
  StageExportUid: optionalUid,
  DeliverableExportUid: optionalUid,
  TimePlusDays: whole,
  TimeMinusDays: whole,
  CostPlusPct: money,
  CostMinusPct: money,
  CostPlusAmount: money,
  CostMinusAmount: money,
  ScopeTolerance: line,
  QualityTolerance: line,
  RiskTolerance: line,
  BenefitTolerance: line,
  ManualStatus: z.enum(["Green", "Amber", "Red"]).nullable(),
  StatusNotes: line,
  ...common,
});

/**
 * The references a register row makes inside this database alone — a stakeholder, an issue, an
 * attachment. They are never written to a file; they are read so that an import can write them
 * back untouched instead of clearing them.
 */
const localRef = z.number().int().nullable();

const qualityRow = z.object({
  QualityRecordId: z.number().int(),
  ExportUid: uid,
  DeliverableExportUid: optionalUid,
  StageExportUid: optionalUid,
  QualityMethod: z.string(),
  QualityCriteria: line,
  PlannedDate: date,
  CompletedDate: date,
  Result: z.enum(["Planned", "In Review", "Passed", "Conditional", "Off-Spec"]),
  ApprovalDate: date,
  ApprovalNotes: line,
  ReviewerStakeholderId: localRef,
  OffSpecIssueId: localRef,
  EvidenceAttachmentId: localRef,
  ...common,
});

const productRow = z.object({
  ProductDescriptionId: z.number().int(),
  ExportUid: uid,
  DeliverableExportUid: optionalUid,
  StageExportUid: optionalUid,
  ProductType: z.enum(PRODUCT_TYPES),
  QualityMethod: line,
  TargetDate: date,
  Status: z.enum(PRODUCT_STATUSES),
  AcceptanceCriteria: z.string(),
  OwnerPersonId: localRef,
  OwnerName: line,
  ApproverPersonId: localRef,
  ApproverName: line,
  ...common,
});

const benefitRow = z.object({
  BenefitId: z.number().int(),
  ExportUid: uid,
  Title: z.string(),
  Category: z.enum(["Financial", "Operational", "Strategic", "Compliance", "Social", "Other"]),
  BaselineValue: line,
  TargetValue: line,
  AchievedToDate: line,
  ResidualExpected: line,
  NetBenefitNotes: line,
  MeasurementMethod: line,
  NextReviewDate: date,
  Status: z.enum(["Planned", "In Progress", "Realized", "Partially Realized", "Not Realized"]),
  ObjectiveId: localRef,
  OwnerStakeholderId: localRef,
  ...common,
});

const followOnRow = z.object({
  FollowOnActionId: z.number().int(),
  ExportUid: uid,
  StageExportUid: optionalUid,
  Title: z.string(),
  Description: line,
  AssignedOwner: line,
  TargetDate: date,
  Status: z.enum(["Open", "Assigned", "Completed"]),
  HandoverNotes: line,
  RiskIssueId: localRef,
  ...common,
});

const lessonRow = z.object({
  LessonId: z.number().int(),
  ExportUid: uid,
  StageExportUid: optionalUid,
  DateLogged: z.coerce.date(),
  LoggedBy: z.string(),
  Audience: z.enum(["Project", "User", "Supplier", "Corporate", "Programme"]),
  Polarity: z.enum(["Positive", "Negative"]),
  EventText: z.string(),
  EffectText: line,
  CausesTrigger: line,
  EarlyWarnings: line,
  IdentifiedAsRisk: z.boolean(),
  Recommendations: z.string(),
  ActionOwner: line,
  ActionStatus: z.enum(["Open", "In Progress", "Embedded", "Closed"]),
  RiskIssueId: localRef,
  ...common,
});

const reportRow = z.object({
  ReportId: z.number().int(),
  ExportUid: uid,
  ReportType: z.enum(REPORT_TYPES),
  OverallRag: z.enum(RAG_STATUSES),
  VisibilityScope: visibilityScopeSchema,
  StageExportUid: optionalUid,
  /** The work packages' keys, as the proc's JSON array of { uid } (migration 126). */
  WorkPackageExportUidsJson: z
    .string()
    .nullable()
    .transform((json) =>
      json === null || json.trim() === ""
        ? []
        : z
            .array(z.object({ uid }))
            .parse(JSON.parse(json))
            .map((row) => lower(row.uid)),
    ),
  Title: z.string(),
  DocumentNumber: z.string(),
  VersionLabel: z.string(),
  ReleaseState: z.enum(["Draft", "Final"]),
  ReportDate: z.coerce.date(),
  PeriodStart: date,
  PeriodEnd: date,
  NextRevisionDate: date,
  AuthorName: z.string(),
  OwnerName: line,
  ClientName: line,
  DocumentLink: line,
  BodyJson: z.string(),
  SnapshotJson: line,
  RiskIssueId: localRef,
  ...common,
});

const revisionRow = z.object({
  ReportExportUid: uid,
  RevisionDate: z.coerce.date(),
  PreviousRevisionDate: date,
  SummaryOfChanges: line,
  ChangesMarked: line,
  VersionLabel: z.string(),
});

const approvalRow = z.object({
  ReportExportUid: uid,
  Name: z.string(),
  Title: line,
  SignatureText: line,
  ApprovalStatus: z.enum(["Pending", "Approved", "Rejected"]),
  DateOfIssue: date,
  VersionLabel: line,
});

const distributionRow = z.object({
  ReportExportUid: uid,
  Name: z.string(),
  Title: line,
  DateOfIssue: date,
  VersionLabel: line,
});

const deliverableRow = z.object({
  KeyDeliverableId: z.number().int(),
  ExportUid: uid,
  IsDeleted: z.boolean(),
});

const madeSchema = z.object({ RowVer: rowVerSchema });

const lower = (value: string) => value.toLowerCase();
const ref = (value: string | null) => (value === null ? null : value.toLowerCase());

/** A calendar day as the file carries it, so no time zone can move one in either direction. */
const day = (value: Date) => value.toISOString().slice(0, 10);
const optionalDay = (value: Date | null) => (value === null ? null : day(value));

interface Registers {
  stages: z.infer<typeof stageRow>[];
  tolerances: z.infer<typeof toleranceRow>[];
  qualityRecords: z.infer<typeof qualityRow>[];
  productDescriptions: z.infer<typeof productRow>[];
  benefits: z.infer<typeof benefitRow>[];
  followOnActions: z.infer<typeof followOnRow>[];
  lessons: z.infer<typeof lessonRow>[];
  reports: z.infer<typeof reportRow>[];
  revisions: z.infer<typeof revisionRow>[];
  approvals: z.infer<typeof approvalRow>[];
  distributions: z.infer<typeof distributionRow>[];
}

const EMPTY: Registers = {
  stages: [],
  tolerances: [],
  qualityRecords: [],
  productDescriptions: [],
  benefits: [],
  followOnActions: [],
  lessons: [],
  reports: [],
  revisions: [],
  approvals: [],
  distributions: [],
};

async function one<T>(proc: string, schema: z.ZodType<T>, params: ProcParams): Promise<T[]> {
  const [rows = []] = await execProcSets(proc, params);
  return z.array(schema).parse(rows);
}

async function loadRegisters(projectId: number | null, actorUserId: number): Promise<Registers> {
  if (projectId === null) return EMPTY;
  const params = { ProjectId: projectId, ActorUserId: actorUserId };
  const [
    [reports = [], revisions = [], approvals = [], distributions = []],
    stages,
    tolerances,
    qualityRecords,
    productDescriptions,
    benefits,
    followOnActions,
    lessons,
  ] = await Promise.all([
    execProcSets("usp_GovernanceReport_ListForTransfer", params),
    one("usp_ProjectStage_ListForTransfer", stageRow, params),
    one("usp_Tolerance_ListForTransfer", toleranceRow, params),
    one("usp_QualityRecord_ListForTransfer", qualityRow, params),
    one("usp_ProductDescription_ListForTransfer", productRow, params),
    one("usp_ProjectBenefit_ListForTransfer", benefitRow, params),
    one("usp_FollowOnAction_ListForTransfer", followOnRow, params),
    one("usp_Lesson_ListForTransfer", lessonRow, params),
  ]);
  return {
    stages,
    tolerances,
    qualityRecords,
    productDescriptions,
    benefits,
    followOnActions,
    lessons,
    reports: z.array(reportRow).parse(reports),
    revisions: z.array(revisionRow).parse(revisions),
    approvals: z.array(approvalRow).parse(approvals),
    distributions: z.array(distributionRow).parse(distributions),
  };
}

function groupByReport<R extends { ReportExportUid: string }, T>(
  rows: R[],
  shape: (row: R) => T,
): Map<string, T[]> {
  const byReport = new Map<string, T[]>();
  for (const row of rows) {
    const key = lower(row.ReportExportUid);
    const list = byReport.get(key) ?? [];
    list.push(shape(row));
    byReport.set(key, list);
  }
  return byReport;
}

const revisionsOf = (rows: Registers["revisions"]) =>
  groupByReport(rows, (row) => ({
    revisionDate: day(row.RevisionDate),
    previousRevisionDate: optionalDay(row.PreviousRevisionDate),
    summaryOfChanges: row.SummaryOfChanges,
    changesMarked: row.ChangesMarked,
    versionLabel: row.VersionLabel,
  }));

const approvalsOf = (rows: Registers["approvals"]) =>
  groupByReport(rows, (row) => ({
    name: row.Name,
    title: row.Title,
    signatureText: row.SignatureText,
    approvalStatus: row.ApprovalStatus,
    dateOfIssue: optionalDay(row.DateOfIssue),
    versionLabel: row.VersionLabel,
  }));

const distributionsOf = (rows: Registers["distributions"]) =>
  groupByReport(rows, (row) => ({
    name: row.Name,
    title: row.Title,
    dateOfIssue: optionalDay(row.DateOfIssue),
    versionLabel: row.VersionLabel,
  }));

const stageValues = (row: z.infer<typeof stageRow>) => ({
  stageNumber: row.StageNumber,
  name: row.Name,
  stageKind: row.StageKind,
  status: row.Status,
  plannedStart: optionalDay(row.PlannedStart),
  plannedEnd: optionalDay(row.PlannedEnd),
  actualStart: optionalDay(row.ActualStart),
  actualEnd: optionalDay(row.ActualEnd),
  baselineBudget: row.BaselineBudget,
  objectives: row.Objectives,
});

const toleranceValues = (row: z.infer<typeof toleranceRow>) => ({
  timePlusDays: row.TimePlusDays,
  timeMinusDays: row.TimeMinusDays,
  costPlusPct: row.CostPlusPct,
  costMinusPct: row.CostMinusPct,
  costPlusAmount: row.CostPlusAmount,
  costMinusAmount: row.CostMinusAmount,
  scopeTolerance: row.ScopeTolerance,
  qualityTolerance: row.QualityTolerance,
  riskTolerance: row.RiskTolerance,
  benefitTolerance: row.BenefitTolerance,
  manualStatus: row.ManualStatus,
  statusNotes: row.StatusNotes,
});

const qualityValues = (row: z.infer<typeof qualityRow>) => ({
  qualityMethod: row.QualityMethod,
  qualityCriteria: row.QualityCriteria,
  plannedDate: optionalDay(row.PlannedDate),
  completedDate: optionalDay(row.CompletedDate),
  result: row.Result,
  approvalDate: optionalDay(row.ApprovalDate),
  approvalNotes: row.ApprovalNotes,
});

const productValues = (row: z.infer<typeof productRow>) => ({
  productType: row.ProductType,
  qualityMethod: row.QualityMethod,
  targetDate: optionalDay(row.TargetDate),
  status: row.Status,
  acceptanceCriteria: row.AcceptanceCriteria,
});

const benefitValues = (row: z.infer<typeof benefitRow>) => ({
  title: row.Title,
  category: row.Category,
  baselineValue: row.BaselineValue,
  targetValue: row.TargetValue,
  achievedToDate: row.AchievedToDate,
  residualExpected: row.ResidualExpected,
  netBenefitNotes: row.NetBenefitNotes,
  measurementMethod: row.MeasurementMethod,
  nextReviewDate: optionalDay(row.NextReviewDate),
  status: row.Status,
});

const followOnValues = (row: z.infer<typeof followOnRow>) => ({
  title: row.Title,
  description: row.Description,
  assignedOwner: row.AssignedOwner,
  targetDate: optionalDay(row.TargetDate),
  status: row.Status,
  handoverNotes: row.HandoverNotes,
});

const lessonValues = (row: z.infer<typeof lessonRow>) => ({
  dateLogged: day(row.DateLogged),
  loggedBy: row.LoggedBy,
  audience: row.Audience,
  polarity: row.Polarity,
  eventText: row.EventText,
  effectText: row.EffectText,
  causesTrigger: row.CausesTrigger,
  earlyWarnings: row.EarlyWarnings,
  identifiedAsRisk: row.IdentifiedAsRisk,
  recommendations: row.Recommendations,
  actionOwner: row.ActionOwner,
  actionStatus: row.ActionStatus,
});

const reportValues = (row: z.infer<typeof reportRow>, registers: Registers) => {
  const key = lower(row.ExportUid);
  return {
    reportType: row.ReportType,
    overallRag: row.OverallRag,
    visibilityScope: row.VisibilityScope,
    title: row.Title,
    documentNumber: row.DocumentNumber,
    versionLabel: row.VersionLabel,
    releaseState: row.ReleaseState,
    reportDate: day(row.ReportDate),
    periodStart: optionalDay(row.PeriodStart),
    periodEnd: optionalDay(row.PeriodEnd),
    nextRevisionDate: optionalDay(row.NextRevisionDate),
    authorName: row.AuthorName,
    ownerName: row.OwnerName,
    clientName: row.ClientName,
    documentLink: row.DocumentLink,
    body: row.BodyJson,
    snapshot: row.SnapshotJson,
    revisions: revisionsOf(registers.revisions).get(key) ?? [],
    approvals: approvalsOf(registers.approvals).get(key) ?? [],
    distributions: distributionsOf(registers.distributions).get(key) ?? [],
  };
};

function buildGovernancePayload(registers: Registers): GovernancePayload {
  const live = <T extends { IsDeleted: boolean }>(rows: T[]) =>
    rows.filter((row) => !row.IsDeleted);
  const stages: StageEntry[] = live(registers.stages).map((row) => ({
    uid: lower(row.ExportUid),
    ...stageValues(row),
  }));
  const tolerances: ToleranceEntry[] = live(registers.tolerances).map((row) => ({
    uid: lower(row.ExportUid),
    stageUid: ref(row.StageExportUid),
    deliverableUid: ref(row.DeliverableExportUid),
    ...toleranceValues(row),
  }));
  const qualityRecords: QualityEntry[] = live(registers.qualityRecords)
    .filter((row) => row.DeliverableExportUid !== null)
    .map((row) => ({
      uid: lower(row.ExportUid),
      deliverableUid: lower(row.DeliverableExportUid ?? ""),
      stageUid: ref(row.StageExportUid),
      ...qualityValues(row),
    }));
  const productDescriptions: ProductEntry[] = live(registers.productDescriptions)
    .filter((row) => row.DeliverableExportUid !== null)
    .map((row) => ({
      uid: lower(row.ExportUid),
      deliverableUid: lower(row.DeliverableExportUid ?? ""),
      stageUid: ref(row.StageExportUid),
      ...productValues(row),
    }));
  const benefits: BenefitEntry[] = live(registers.benefits).map((row) => ({
    uid: lower(row.ExportUid),
    ...benefitValues(row),
  }));
  const followOnActions: FollowOnEntry[] = live(registers.followOnActions).map((row) => ({
    uid: lower(row.ExportUid),
    stageUid: ref(row.StageExportUid),
    ...followOnValues(row),
  }));
  const lessons: LessonEntry[] = live(registers.lessons).map((row) => ({
    uid: lower(row.ExportUid),
    stageUid: ref(row.StageExportUid),
    ...lessonValues(row),
  }));
  const reports: ReportEntry[] = live(registers.reports).map((row) => ({
    uid: lower(row.ExportUid),
    stageUid: ref(row.StageExportUid),
    workPackageUids: row.WorkPackageExportUidsJson,
    ...reportValues(row, registers),
  }));
  return {
    stages,
    tolerances,
    qualityRecords,
    productDescriptions,
    benefits,
    followOnActions,
    lessons,
    reports,
  };
}

/**
 * The local side of the comparison. Every row is shaped exactly as the planner resolves a file
 * entry — a stage named by its key, a work package by the id it has here — so a row that has not
 * changed compares equal rather than reading as an edit.
 */
function buildLocal(registers: Registers, deliverableIdsByUid: Record<string, number>) {
  const row = <T extends { IsDeleted: boolean; UpdatedAtUtc: Date; RowVer: number }>(
    id: number,
    source: T & { ExportUid: string },
    values: Record<string, unknown>,
    keep: Record<string, unknown> = {},
  ): LocalGovernanceRow => ({
    id,
    uid: lower(source.ExportUid),
    isDeleted: source.IsDeleted,
    updatedAtMs: source.UpdatedAtUtc.getTime(),
    rowVer: source.RowVer,
    values,
    keep,
  });
  const deliverableId = (uid: string | null) =>
    uid === null ? null : (deliverableIdsByUid[uid] ?? null);

  const local: GovernanceLocal = {
    stages: registers.stages.map((s) => row(s.StageId, s, stageValues(s))),
    tolerances: registers.tolerances.map((t) =>
      row(t.ToleranceId, t, {
        ...toleranceValues(t),
        stageUid: ref(t.StageExportUid),
        deliverableId: deliverableId(ref(t.DeliverableExportUid)),
      }),
    ),
    qualityRecords: registers.qualityRecords.map((q) =>
      row(
        q.QualityRecordId,
        q,
        {
          ...qualityValues(q),
          stageUid: ref(q.StageExportUid),
          deliverableId: deliverableId(ref(q.DeliverableExportUid)),
        },
        {
          ReviewerStakeholderId: q.ReviewerStakeholderId,
          OffSpecIssueId: q.OffSpecIssueId,
          EvidenceAttachmentId: q.EvidenceAttachmentId,
        },
      ),
    ),
    productDescriptions: registers.productDescriptions.map((d) =>
      row(
        d.ProductDescriptionId,
        d,
        {
          ...productValues(d),
          stageUid: ref(d.StageExportUid),
          deliverableId: deliverableId(ref(d.DeliverableExportUid)),
        },
        {
          OwnerPersonId: d.OwnerPersonId,
          OwnerName: d.OwnerName,
          ApproverPersonId: d.ApproverPersonId,
          ApproverName: d.ApproverName,
        },
      ),
    ),
    benefits: registers.benefits.map((b) =>
      row(b.BenefitId, b, benefitValues(b), {
        ObjectiveId: b.ObjectiveId,
        OwnerStakeholderId: b.OwnerStakeholderId,
      }),
    ),
    followOnActions: registers.followOnActions.map((f) =>
      row(
        f.FollowOnActionId,
        f,
        { ...followOnValues(f), stageUid: ref(f.StageExportUid) },
        {
          RiskIssueId: f.RiskIssueId,
        },
      ),
    ),
    lessons: registers.lessons.map((l) =>
      row(
        l.LessonId,
        l,
        { ...lessonValues(l), stageUid: ref(l.StageExportUid) },
        {
          RiskIssueId: l.RiskIssueId,
        },
      ),
    ),
    reports: registers.reports.map((g) =>
      row(
        g.ReportId,
        g,
        {
          ...reportValues(g, registers),
          stageUid: ref(g.StageExportUid),
          workPackageIds: g.WorkPackageExportUidsJson.flatMap((u) => deliverableId(u) ?? []),
        },
        { RiskIssueId: g.RiskIssueId },
      ),
    ),
    deliverableIdsByUid,
  };
  return local;
}

async function deliverableIds(
  projectId: number | null,
  actorUserId: number,
): Promise<Record<string, number>> {
  if (projectId === null) return {};
  const rows = await one("usp_KeyDeliverable_ListForTransfer", deliverableRow, {
    ProjectId: projectId,
    ActorUserId: actorUserId,
  });
  const byUid: Record<string, number> = {};
  for (const row of rows) {
    if (!row.IsDeleted) byUid[lower(row.ExportUid)] = row.KeyDeliverableId;
  }
  return byUid;
}

const text = (value: unknown) => (typeof value === "string" ? value : null);
const required = (value: unknown) => text(value) ?? "";
const number = (value: unknown) => (typeof value === "number" ? value : null);
const flag = (value: unknown) => value === true;
const dayParam = (value: unknown) =>
  typeof value === "string" ? new Date(`${value}T00:00:00Z`) : null;
const requiredDay = (value: unknown) => dayParam(value) ?? new Date(0);

async function applyPlan(
  tx: DbTransaction,
  projectId: number,
  actorUserId: number,
  plan: GovernancePlan,
): Promise<void> {
  const ids = new Map<string, { id: number; rowVer: number }>(plan.localIds);
  const write = async (proc: string, params: ProcParams) =>
    (
      await execProcTx<Record<string, unknown>>(tx, proc, {
        ...params,
        ActorUserId: actorUserId,
      })
    )[0] ?? {};
  const remember = (op: GovernanceOp, row: Record<string, unknown>, idColumn: string) => {
    ids.set(`${op.table}:${op.uid}`, {
      id: number(row[idColumn]) ?? 0,
      rowVer: madeSchema.parse(row).RowVer,
    });
  };
  const stageId = (value: unknown) => {
    const uidValue = text(value);
    if (uidValue === null) return null;
    const stage = ids.get(`stages:${uidValue}`);
    if (!stage) throw new Error("A stage was used before it was written");
    return stage.id;
  };

  for (const op of plan.ops) {
    const v = op.values;
    if (op.table === "stages") {
      const params = {
        Name: required(v.name),
        StageKind: required(v.stageKind),
        Status: required(v.status),
        StageNumber: number(v.stageNumber),
        PlannedStart: dayParam(v.plannedStart),
        PlannedEnd: dayParam(v.plannedEnd),
        ActualStart: dayParam(v.actualStart),
        ActualEnd: dayParam(v.actualEnd),
        BaselineBudget: number(v.baselineBudget),
        Objectives: text(v.objectives),
      };
      const row =
        op.id === null
          ? await write("usp_ProjectStage_Create", {
              ProjectId: projectId,
              ...params,
              ExportUid: op.uid,
            })
          : await write("usp_ProjectStage_Update", {
              StageId: op.id,
              RowVer: op.rowVer,
              ...params,
            });
      remember(op, row, "StageId");
      continue;
    }

    if (op.table === "tolerances") {
      const row = await write("usp_Tolerance_Set", {
        ProjectId: projectId,
        ToleranceId: op.id,
        RowVer: op.rowVer,
        StageId: stageId(v.stageUid),
        KeyDeliverableId: number(v.deliverableId),
        TimePlusDays: number(v.timePlusDays),
        TimeMinusDays: number(v.timeMinusDays),
        CostPlusPct: number(v.costPlusPct),
        CostMinusPct: number(v.costMinusPct),
        CostPlusAmount: number(v.costPlusAmount),
        CostMinusAmount: number(v.costMinusAmount),
        ScopeTolerance: text(v.scopeTolerance),
        QualityTolerance: text(v.qualityTolerance),
        RiskTolerance: text(v.riskTolerance),
        BenefitTolerance: text(v.benefitTolerance),
        ManualStatus: text(v.manualStatus),
        StatusNotes: text(v.statusNotes),
        ExportUid: op.uid,
      });
      remember(op, row, "ToleranceId");
      continue;
    }

    if (op.table === "qualityRecords") {
      const params = {
        KeyDeliverableId: number(v.deliverableId),
        QualityMethod: required(v.qualityMethod),
        StageId: stageId(v.stageUid),
        QualityCriteria: text(v.qualityCriteria),
        PlannedDate: dayParam(v.plannedDate),
        CompletedDate: dayParam(v.completedDate),
        Result: required(v.result),
      };
      const row =
        op.id === null
          ? await write("usp_QualityRecord_Create", {
              ProjectId: projectId,
              ...params,
              ApprovalDate: dayParam(v.approvalDate),
              ApprovalNotes: text(v.approvalNotes),
              ExportUid: op.uid,
            })
          : await write("usp_QualityRecord_Update", {
              QualityRecordId: op.id,
              RowVer: op.rowVer,
              ...params,
              ...op.keep,
            });
      remember(op, row, "QualityRecordId");
      continue;
    }

    if (op.table === "productDescriptions") {
      const params = {
        KeyDeliverableId: number(v.deliverableId),
        AcceptanceCriteria: required(v.acceptanceCriteria),
        ProductType: required(v.productType),
        StageId: stageId(v.stageUid),
        QualityMethod: text(v.qualityMethod),
        TargetDate: dayParam(v.targetDate),
        Status: required(v.status),
      };
      const row =
        op.id === null
          ? await write("usp_ProductDescription_Create", {
              ProjectId: projectId,
              ...params,
              ExportUid: op.uid,
            })
          : await write("usp_ProductDescription_Update", {
              ProductDescriptionId: op.id,
              RowVer: op.rowVer,
              ...params,
              ...op.keep,
            });
      remember(op, row, "ProductDescriptionId");
      continue;
    }

    if (op.table === "benefits") {
      const params = {
        Title: required(v.title),
        Category: required(v.category),
        BaselineValue: text(v.baselineValue),
        TargetValue: text(v.targetValue),
        AchievedToDate: text(v.achievedToDate),
        ResidualExpected: text(v.residualExpected),
        NetBenefitNotes: text(v.netBenefitNotes),
        MeasurementMethod: text(v.measurementMethod),
        NextReviewDate: dayParam(v.nextReviewDate),
        Status: required(v.status),
      };
      const row =
        op.id === null
          ? await write("usp_ProjectBenefit_Create", {
              ProjectId: projectId,
              ...params,
              ExportUid: op.uid,
            })
          : await write("usp_ProjectBenefit_Update", {
              BenefitId: op.id,
              RowVer: op.rowVer,
              ...params,
              ...op.keep,
            });
      remember(op, row, "BenefitId");
      continue;
    }

    if (op.table === "followOnActions") {
      const params = {
        Title: required(v.title),
        StageId: stageId(v.stageUid),
        Description: text(v.description),
        AssignedOwner: text(v.assignedOwner),
        TargetDate: dayParam(v.targetDate),
        Status: required(v.status),
        HandoverNotes: text(v.handoverNotes),
      };
      const row =
        op.id === null
          ? await write("usp_FollowOnAction_Create", {
              ProjectId: projectId,
              ...params,
              ExportUid: op.uid,
            })
          : await write("usp_FollowOnAction_Update", {
              FollowOnActionId: op.id,
              RowVer: op.rowVer,
              ...params,
              ...op.keep,
            });
      remember(op, row, "FollowOnActionId");
      continue;
    }

    if (op.table === "lessons") {
      const params = {
        DateLogged: requiredDay(v.dateLogged),
        LoggedBy: required(v.loggedBy),
        EventText: required(v.eventText),
        Recommendations: required(v.recommendations),
        StageId: stageId(v.stageUid),
        Audience: required(v.audience),
        Polarity: required(v.polarity),
        EffectText: text(v.effectText),
        CausesTrigger: text(v.causesTrigger),
        EarlyWarnings: text(v.earlyWarnings),
        IdentifiedAsRisk: flag(v.identifiedAsRisk),
        ActionOwner: text(v.actionOwner),
        ActionStatus: required(v.actionStatus),
      };
      const row =
        op.id === null
          ? await write("usp_Lesson_Create", { ProjectId: projectId, ...params, ExportUid: op.uid })
          : await write("usp_Lesson_Update", {
              LessonId: op.id,
              RowVer: op.rowVer,
              ...params,
              ...op.keep,
            });
      remember(op, row, "LessonId");
      continue;
    }

    const params = {
      Title: required(v.title),
      ReportDate: requiredDay(v.reportDate),
      BodyJson: required(v.body),
      StageId: stageId(v.stageUid),
      WorkPackageIdsJson: JSON.stringify(
        Array.isArray(v.workPackageIds)
          ? v.workPackageIds.filter((id) => typeof id === "number")
          : [],
      ),
      PeriodStart: dayParam(v.periodStart),
      PeriodEnd: dayParam(v.periodEnd),
      NextRevisionDate: dayParam(v.nextRevisionDate),
      OwnerName: text(v.ownerName),
      ClientName: text(v.clientName),
      DocumentLink: text(v.documentLink),
      OverallRag: required(v.overallRag),
      VisibilityScope: required(v.visibilityScope),
    };
    const row =
      op.id === null
        ? await write("usp_GovernanceReport_CreateDraft", {
            ProjectId: projectId,
            ReportType: required(v.reportType),
            ...params,
            ExportUid: op.uid,
          })
        : await write("usp_GovernanceReport_Update", {
            ReportId: op.id,
            RowVer: op.rowVer,
            ...params,
            ...op.keep,
            VersionLabel: text(v.versionLabel),
          });
    remember(op, row, "ReportId");
    const made = ids.get(`reports:${op.uid}`) ?? { id: 0, rowVer: 0 };
    const reportId = made.id;

    /**
     * A document that was issued elsewhere comes back issued. Neither writing a draft nor editing
     * one releases a report, so a Final report is released again here from the very record it was
     * frozen with, before its cover tables are written against the version it carries. A report
     * already issued here is never an update at all: the planner leaves it standing. Without this
     * an issued report would return editable, at version 0.1, with the board's wording no longer
     * protected.
     */
    const snapshot = text(v.snapshot);
    if (v.releaseState === "Final" && snapshot !== null && snapshot !== "") {
      await write("usp_GovernanceReport_Finalize", {
        ReportId: reportId,
        RowVer: made.rowVer,
        SnapshotJson: snapshot,
        VersionLabel: text(v.versionLabel),
        SummaryOfChanges: null,
      });
    }

    await write("usp_GovernanceReport_SetApprovals", {
      ReportId: reportId,
      ApprovalsJson: JSON.stringify(Array.isArray(v.approvals) ? v.approvals : []),
    });
    await write("usp_GovernanceReport_SetDistribution", {
      ReportId: reportId,
      DistributionJson: JSON.stringify(Array.isArray(v.distributions) ? v.distributions : []),
    });
    /** Last, because releasing the report writes a revision line of its own over the saved history. */
    await write("usp_GovernanceReport_SetRevisions", {
      ReportId: reportId,
      RevisionsJson: JSON.stringify(Array.isArray(v.revisions) ? v.revisions : []),
    });
  }
}

export const governanceTransfer = defineTransfer({
  key: "governance",
  schemaVersion: GOVERNANCE_SCHEMA_VERSION,
  payloadSchema: governancePayloadSchema,
  migrations: GOVERNANCE_PAYLOAD_MIGRATIONS,

  async buildPayload(ctx) {
    return buildGovernancePayload(await loadRegisters(ctx.projectId, ctx.actorUserId));
  },

  async plan(ctx, payload, file) {
    const registers = await loadRegisters(ctx.projectId, ctx.actorUserId);
    const local = buildLocal(registers, await deliverableIds(ctx.projectId, ctx.actorUserId));
    const plan = planGovernance({ local, payload, exportedAtMs: Date.parse(file.exportedAtUtc) });
    return {
      report: plan.report,
      apply: (tx, projectId) => applyPlan(tx, projectId, ctx.actorUserId, plan),
    };
  },
});
