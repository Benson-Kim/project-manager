import { execProc } from "@/lib/db";
import {
  projectStageRowSchema,
  toleranceRowSchema,
  type AuthorizeStageGateParsed,
  type CreateStageParsed,
  type DeleteStageParsed,
  type DeleteToleranceParsed,
  type ProjectStage,
  type SetToleranceParsed,
  type Tolerance,
  type UpdateStageParsed,
} from "../schemas/stage-tolerance";

/**
 * Stages and tolerances repository (ADR-0002) — stored procedures only, every row zod-parsed at
 * the boundary. Each function takes already-parsed input and never re-parses it. The procs decide
 * who may write: a stage and the tolerances held against it need the project's Manager.
 */

/** A list page large enough for a project's whole stage plan, which is a dozen rows at most. */
const PAGE_SIZE = 100;

const asDate = (value: Date | null) => value ?? null;

export async function listProjectStages(
  projectId: number,
  actorUserId: number,
): Promise<ProjectStage[]> {
  const rows = await execProc("usp_ProjectStage_List", {
    ActorUserId: actorUserId,
    ProjectId: projectId,
    SortBy: "StageNumber",
    SortDir: "asc",
    Page: 1,
    PageSize: PAGE_SIZE,
  });
  return rows.map((row) => projectStageRowSchema.parse(row));
}

export async function createProjectStage(
  input: CreateStageParsed,
  actorUserId: number,
): Promise<ProjectStage> {
  const rows = await execProc("usp_ProjectStage_Create", {
    ProjectId: input.projectId,
    Name: input.name,
    StageKind: input.stageKind,
    Status: input.status,
    StageNumber: input.stageNumber ?? null,
    PlannedStart: asDate(input.plannedStart),
    PlannedEnd: asDate(input.plannedEnd),
    ActualStart: asDate(input.actualStart),
    ActualEnd: asDate(input.actualEnd),
    BaselineBudget: input.baselineBudget ?? null,
    Objectives: input.objectives,
    ActorUserId: actorUserId,
  });
  return projectStageRowSchema.parse(rows[0]);
}

export async function updateProjectStage(
  input: UpdateStageParsed,
  actorUserId: number,
): Promise<ProjectStage> {
  const rows = await execProc("usp_ProjectStage_Update", {
    StageId: input.stageId,
    RowVer: input.rowVer,
    Name: input.name,
    StageKind: input.stageKind,
    Status: input.status,
    StageNumber: input.stageNumber ?? null,
    PlannedStart: asDate(input.plannedStart),
    PlannedEnd: asDate(input.plannedEnd),
    ActualStart: asDate(input.actualStart),
    ActualEnd: asDate(input.actualEnd),
    BaselineBudget: input.baselineBudget ?? null,
    Objectives: input.objectives,
    ActorUserId: actorUserId,
  });
  return projectStageRowSchema.parse(rows[0]);
}

/** Records the board's authorisation, and the decision it was taken in, against the stage. */
export async function authorizeStageGate(
  input: AuthorizeStageGateParsed,
  actorUserId: number,
): Promise<ProjectStage> {
  const rows = await execProc("usp_ProjectStage_AuthorizeGate", {
    StageId: input.stageId,
    RowVer: input.rowVer,
    GateDecisionId: input.gateDecisionId ?? null,
    Status: input.status,
    ActorUserId: actorUserId,
  });
  return projectStageRowSchema.parse(rows[0]);
}

export async function deleteProjectStage(
  input: DeleteStageParsed,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_ProjectStage_Delete", {
    StageId: input.stageId,
    RowVer: input.rowVer,
    ActorUserId: actorUserId,
  });
}

export async function listTolerances(projectId: number, actorUserId: number): Promise<Tolerance[]> {
  const rows = await execProc("usp_Tolerance_List", {
    ActorUserId: actorUserId,
    ProjectId: projectId,
    SortBy: "StageNumber",
    SortDir: "asc",
    Page: 1,
    PageSize: PAGE_SIZE,
  });
  return rows.map((row) => toleranceRowSchema.parse(row));
}

/** Creates the tolerance for a level, or replaces the one it already has. */
export async function setTolerance(
  input: SetToleranceParsed,
  actorUserId: number,
): Promise<Tolerance> {
  const rows = await execProc("usp_Tolerance_Set", {
    ProjectId: input.projectId,
    ToleranceId: input.toleranceId ?? null,
    RowVer: input.rowVer ?? null,
    StageId: input.stageId ?? null,
    KeyDeliverableId: input.keyDeliverableId ?? null,
    TimePlusDays: input.timePlusDays ?? null,
    TimeMinusDays: input.timeMinusDays ?? null,
    CostPlusPct: input.costPlusPct ?? null,
    CostMinusPct: input.costMinusPct ?? null,
    CostPlusAmount: input.costPlusAmount ?? null,
    CostMinusAmount: input.costMinusAmount ?? null,
    ScopeTolerance: input.scopeTolerance,
    QualityTolerance: input.qualityTolerance,
    RiskTolerance: input.riskTolerance,
    BenefitTolerance: input.benefitTolerance,
    ManualStatus: input.manualStatus ?? null,
    StatusNotes: input.statusNotes,
    ActorUserId: actorUserId,
  });
  return toleranceRowSchema.parse(rows[0]);
}

export async function deleteTolerance(
  input: DeleteToleranceParsed,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_Tolerance_Delete", {
    ToleranceId: input.toleranceId,
    RowVer: input.rowVer,
    ActorUserId: actorUserId,
  });
}
