import { z } from "zod";

/**
 * Management stages and tolerances (app.ProjectStage, app.Tolerance, migration 117) — zod
 * contracts for the governance module. Row schemas mirror the SELECT shape of their procs
 * exactly; input schemas are the single validation source shared by the view and the actions.
 *
 * A tolerance sits at one level: a stage, a work package, or the project itself when it names
 * neither. The proc says the same, and the table's own check constraint says it a third time.
 */

export const STAGE_KINDS = ["Initiation", "Delivery", "Closure"] as const;

export type StageKind = (typeof STAGE_KINDS)[number];

export const STAGE_STATUSES = [
  "Planned",
  "Authorized",
  "In Progress",
  "In Exception",
  "Completed",
  "Closed",
] as const;

export type StageStatus = (typeof STAGE_STATUSES)[number];

export const RAG_STATUSES = ["Green", "Amber", "Red"] as const;

export type RagStatus = (typeof RAG_STATUSES)[number];

export const TOLERANCE_SCOPE_KINDS = ["Project", "Stage", "WorkPackage"] as const;

export type ToleranceScopeKind = (typeof TOLERANCE_SCOPE_KINDS)[number];

/** The work breakdown kinds a key deliverable can carry once a project runs stages. */
export const NODE_KINDS = ["Stage", "WorkPackage", "Product", "Deliverable"] as const;

export type NodeKind = (typeof NODE_KINDS)[number];

export const STAGE_NAME_MAX = 200;
export const QUALITATIVE_TOLERANCE_MAX = 1000;

export const stageKindSchema = z.enum(STAGE_KINDS);
export const stageStatusSchema = z.enum(STAGE_STATUSES);
export const ragStatusSchema = z.enum(RAG_STATUSES);
export const nodeKindSchema = z.enum(NODE_KINDS);

/** The sort keys usp_ProjectStage_List accepts, in its whitelist order. */
export const STAGE_SORT = ["StageNumber", "Name", "Status", "PlannedStart", "PlannedEnd"] as const;

/** The sort keys usp_Tolerance_List accepts. */
export const TOLERANCE_SORT = ["StageNumber", "ScopeName", "ManualStatus", "UpdatedAtUtc"] as const;

const id = z.coerce.number().int().positive();
const rowVer = z.coerce.number().int().nonnegative();
const dateString = z.coerce.date().nullable();
const money = z.coerce.number().nullable();

/** One row of usp_ProjectStage_{List,Create,Update,AuthorizeGate}. */
export const projectStageRowSchema = z
  .object({
    StageId: z.number().int(),
    ProjectId: z.number().int(),
    StageNumber: z.number().int(),
    Name: z.string(),
    StageKind: stageKindSchema,
    Status: stageStatusSchema,
    PlannedStart: dateString,
    PlannedEnd: dateString,
    ActualStart: dateString,
    ActualEnd: dateString,
    BaselineBudget: money,
    Objectives: z.string().nullable(),
    GateDecisionId: z.number().int().nullable(),
    AuthorizedByUserId: z.number().int().nullable(),
    AuthorizedAtUtc: dateString,
    WorkPackageCount: z.coerce.number().int().nonnegative(),
    // Only the list procedure rolls the forecast up; a stage read back from a write procedure
    // carries no figure at all, which is not the same as a stage forecast to spend nothing.
    ForecastSpend: money.optional(),
    RowVer: rowVer,
  })
  .transform((row) => ({
    stageId: row.StageId,
    projectId: row.ProjectId,
    stageNumber: row.StageNumber,
    name: row.Name,
    stageKind: row.StageKind,
    status: row.Status,
    plannedStart: row.PlannedStart,
    plannedEnd: row.PlannedEnd,
    actualStart: row.ActualStart,
    actualEnd: row.ActualEnd,
    baselineBudget: row.BaselineBudget,
    objectives: row.Objectives,
    gateDecisionId: row.GateDecisionId,
    authorizedByUserId: row.AuthorizedByUserId,
    authorizedAtUtc: row.AuthorizedAtUtc,
    workPackageCount: row.WorkPackageCount,
    forecastSpend: row.ForecastSpend ?? null,
    rowVer: row.RowVer,
  }));

export type ProjectStage = z.infer<typeof projectStageRowSchema>;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => (value == null || value === "" ? null : value));

const optionalDate = z.coerce
  .date()
  .nullish()
  .transform((value) => value ?? null);

const stageFields = {
  name: z.string().trim().min(1).max(STAGE_NAME_MAX),
  stageKind: stageKindSchema,
  status: stageStatusSchema,
  stageNumber: z.coerce.number().int().positive().nullish(),
  plannedStart: optionalDate,
  plannedEnd: optionalDate,
  actualStart: optionalDate,
  actualEnd: optionalDate,
  baselineBudget: z.coerce.number().nonnegative().nullish(),
  objectives: z
    .string()
    .nullish()
    .transform((value) => (value == null || value.trim() === "" ? null : value)),
};

/** A pair of dates is only ever an error when both are there and run backwards. */
const endsAfterStart = (
  value: { plannedStart: Date | null; plannedEnd: Date | null },
  ctx: z.RefinementCtx,
) => {
  if (value.plannedStart && value.plannedEnd && value.plannedEnd < value.plannedStart)
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["plannedEnd"],
      message: "The planned end comes before the planned start",
    });
};

export const createStageInput = z
  .object({ projectId: id, ...stageFields })
  .superRefine(endsAfterStart);

export type CreateStageInput = z.input<typeof createStageInput>;
export type CreateStageParsed = z.infer<typeof createStageInput>;

export const updateStageInput = z
  .object({ stageId: id, rowVer, ...stageFields })
  .superRefine(endsAfterStart);

export type UpdateStageInput = z.input<typeof updateStageInput>;
export type UpdateStageParsed = z.infer<typeof updateStageInput>;

export const authorizeStageGateInput = z.object({
  stageId: id,
  rowVer,
  gateDecisionId: z.coerce.number().int().positive().nullish(),
  status: stageStatusSchema,
});

export type AuthorizeStageGateInput = z.input<typeof authorizeStageGateInput>;
export type AuthorizeStageGateParsed = z.infer<typeof authorizeStageGateInput>;

export const deleteStageInput = z.object({ stageId: id, rowVer });

export type DeleteStageParsed = z.infer<typeof deleteStageInput>;

/** One row of usp_Tolerance_{List,Set}. */
export const toleranceRowSchema = z
  .object({
    ToleranceId: z.number().int(),
    ProjectId: z.number().int(),
    StageId: z.number().int().nullable(),
    KeyDeliverableId: z.number().int().nullable(),
    TimePlusDays: z.number().int().nullable(),
    TimeMinusDays: z.number().int().nullable(),
    CostPlusPct: money,
    CostMinusPct: money,
    CostPlusAmount: money,
    CostMinusAmount: money,
    ScopeTolerance: z.string().nullable(),
    QualityTolerance: z.string().nullable(),
    RiskTolerance: z.string().nullable(),
    BenefitTolerance: z.string().nullable(),
    ManualStatus: ragStatusSchema.nullable(),
    StatusNotes: z.string().nullable(),
    StageNumber: z.number().int().nullable(),
    ScopeName: z.string().nullable(),
    ScopeKind: z.enum(TOLERANCE_SCOPE_KINDS),
    PlannedEnd: dateString,
    ActualEnd: dateString,
    BaselineBudget: money,
    RowVer: rowVer,
  })
  .transform((row) => ({
    toleranceId: row.ToleranceId,
    projectId: row.ProjectId,
    stageId: row.StageId,
    keyDeliverableId: row.KeyDeliverableId,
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
    stageNumber: row.StageNumber,
    scopeName: row.ScopeName,
    scopeKind: row.ScopeKind,
    plannedEnd: row.PlannedEnd,
    actualEnd: row.ActualEnd,
    baselineBudget: row.BaselineBudget,
    rowVer: row.RowVer,
  }));

export type Tolerance = z.infer<typeof toleranceRowSchema>;

const nonNegative = z.coerce.number().nonnegative().nullish();

export const setToleranceInput = z
  .object({
    projectId: id,
    toleranceId: z.coerce.number().int().positive().nullish(),
    rowVer: z.coerce.number().int().nonnegative().nullish(),
    stageId: z.coerce.number().int().positive().nullish(),
    keyDeliverableId: z.coerce.number().int().positive().nullish(),
    timePlusDays: z.coerce.number().int().nonnegative().nullish(),
    timeMinusDays: z.coerce.number().int().nonnegative().nullish(),
    costPlusPct: nonNegative,
    costMinusPct: nonNegative,
    costPlusAmount: nonNegative,
    costMinusAmount: nonNegative,
    scopeTolerance: optionalText(QUALITATIVE_TOLERANCE_MAX),
    qualityTolerance: optionalText(QUALITATIVE_TOLERANCE_MAX),
    riskTolerance: optionalText(QUALITATIVE_TOLERANCE_MAX),
    benefitTolerance: optionalText(QUALITATIVE_TOLERANCE_MAX),
    manualStatus: ragStatusSchema.nullish(),
    statusNotes: z
      .string()
      .nullish()
      .transform((value) => (value == null || value.trim() === "" ? null : value)),
  })
  .superRefine((value, ctx) => {
    if (value.stageId != null && value.keyDeliverableId != null)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["stageId"],
        message: "A tolerance belongs to one level, not two",
      });
    if (value.toleranceId != null && value.rowVer == null)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["rowVer"],
        message: "An existing tolerance needs its version",
      });
  });

export type SetToleranceInput = z.input<typeof setToleranceInput>;
export type SetToleranceParsed = z.infer<typeof setToleranceInput>;

export const deleteToleranceInput = z.object({ toleranceId: id, rowVer });

export type DeleteToleranceParsed = z.infer<typeof deleteToleranceInput>;
