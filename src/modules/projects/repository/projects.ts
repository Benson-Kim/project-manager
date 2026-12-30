import { cache } from "react";
import { z } from "zod";
import { actorAccessSchema } from "@/lib/auth/actor-access";
import { execProc } from "@/lib/db";
import { fetchAllOptionPages } from "@/lib/paginated-options";
import { personRef } from "@/modules/people/schemas/person-ref";
import { DEFAULT_PAGE_SIZE, toProcListParams, type ListParams } from "@/lib/list-params";
import {
  createProjectInput,
  projectListRowSchema,
  projectRowSchema,
  projectSearchRowSchema,
  updateProjectInput,
  type CreateProjectInput,
  type CreateProjectParsed,
  type ProjectFilters,
  type ProjectListRow,
  type ProjectRow,
  type ProjectSearchRow,
  type UpdateProjectInput,
} from "../schemas/project";
import type { ProjectOption } from "../project-options";

/**
 * Project repository — stored procedures only , every row zod-parsed
 * at the boundary (STANDARDS §2.5), list params forwarded 1:1 .
 */

function toProcParams(input: CreateProjectParsed) {
  const manager = personRef(input.projectManagerPersonId, input.projectManager);
  const analyst = personRef(input.businessAnalystPersonId, input.businessAnalyst);
  const sponsor = personRef(input.projectSponsorPersonId, input.projectSponsor);
  return {
    ProjectName: input.projectName,
    ProjectManager: manager.text,
    BusinessAnalyst: analyst.text,
    ProjectDocs: input.projectDocs ?? null,
    ProjectSponsor: sponsor.text,
    ProjectManagerPersonId: manager.personId,
    BusinessAnalystPersonId: analyst.personId,
    ProjectSponsorPersonId: sponsor.personId,
    DateOfProject: input.dateOfProject ?? null,
    ProblemStatement: input.problemStatement ?? null,
    CurrentState: input.currentState ?? null,
    FutureState: input.futureState ?? null,
    UserImpact: input.userImpact ?? null,
    Mandate: input.mandate ?? null,
    ProjectStatusCom: input.projectStatusCom ?? null,
    ExistBusMod: input.existBusMod ?? null,
    A1: input.a1,
    DA: input.da,
    DAS: input.das,
    DO: input.do,
    FinancingSource: input.financingSource ?? null,
    FinancingCost: input.financingCost ?? null,
    RecurrentCost: input.recurrentCost ?? null,
    PurchaseEquipment: input.purchaseEquipment,
    EquipmentNotes: input.equipmentNotes ?? null,
    StartDate: input.startDate ?? null,
    EndDate: input.endDate ?? null,
    SimilarProject: input.similarProject,
    ProjectPriority: input.projectPriority ?? null,
    EstimatedCompletionDate: input.estimatedCompletionDate ?? null,
    ProjectStatus: input.projectStatus ?? null,
    ProjectPhase: input.projectPhase ?? null,
    RiskLevel: input.riskLevel ?? null,
    PoRequisitionStatus: input.poRequisitionStatus ?? null,
    RequisitionStatus: input.requisitionStatus ?? null,
    DoNothing: input.doNothing ?? null,
    AlternativeSolutions: input.alternativeSolutions ?? null,
    ExpectedBenefits: input.expectedBenefits ?? null,
    SuccessMetrics: input.successMetrics ?? null,
    EstimatedRoi: input.estimatedRoi ?? null,
    ProjectScope: input.projectScope ?? null,
    KeyDependencies: input.keyDependencies ?? null,
    /** The objectives travel as a JSON array of labels; null is "the form did not show it". */
    ObjectiveAlignment:
      input.objectiveAlignment == null ? null : JSON.stringify(input.objectiveAlignment),
    ...scheduleParams(input),
  };
}

/** Sent only when set: a form without them keeps the project's. The governance mode, code and
 *  tailoring notes are not the project form's; they go through the governance settings. */
function scheduleParams(input: CreateProjectParsed) {
  return {
    ...(input.progressRollupMode === undefined
      ? {}
      : { ProgressRollupMode: input.progressRollupMode }),
    ...(input.workingDaysMode === undefined ? {} : { WorkingDaysMode: input.workingDaysMode }),
  };
}

/** False when this person already holds as many projects as they may create. */
export async function hasRoomForProject(actorUserId: number): Promise<boolean> {
  const rows = await execProc("usp_Project_GetCreateRoom", { ActorUserId: actorUserId });
  return z.object({ HasRoom: z.boolean() }).parse(rows[0]).HasRoom;
}

export async function createProject(
  input: CreateProjectInput,
  actorUserId: number,
): Promise<ProjectRow> {
  const parsed = createProjectInput.parse(input);
  const rows = await execProc<ProjectRow>("usp_Project_Create", {
    ...toProcParams(parsed),
    ActorUserId: actorUserId,
  });
  return projectRowSchema.parse(rows[0]);
}

export async function getProjectById(projectId: number, actorUserId: number): Promise<ProjectRow> {
  const rows = await execProc<ProjectRow>("usp_Project_GetById", {
    ProjectId: projectId,
    ActorUserId: actorUserId,
  });
  return projectRowSchema.parse(rows[0]);
}

export async function listProjects(
  params: ListParams,
  actorUserId: number,
  filters: ProjectFilters = {},
  pageSize: number = DEFAULT_PAGE_SIZE,
): Promise<ProjectListRow[]> {
  const rows = await execProc<ProjectListRow>("usp_Project_List", {
    ActorUserId: actorUserId,
    ProjectId: null,
    Status: filters.status ?? null,
    Priority: filters.priority ?? null,
    ...toProcListParams(params, pageSize),
  });
  return rows.map((r) => projectListRowSchema.parse(r));
}

const projectOptionRowSchema = z.object({
  ProjectId: z.number().int(),
  ProjectName: z.string(),
  ActorAccess: actorAccessSchema,
});

/**
 * Every project the actor can see, by name, with their access level — the shell's
 * project switcher and the cross-project pickers/filters. Cached per request, so
 * the layout and the page share one lightweight usp_Project_ListOptions call.
 */
export const PROJECT_LIST_PAGE_MAX = 100;
const PROJECT_OPTION_PAGES_MAX = 100;

/** Every project the actor can see, by name: the rows the options and the template picker read. */
export const listAllProjects = cache(async (actorUserId: number): Promise<ProjectListRow[]> => {
  return fetchAllOptionPages<ProjectListRow>({
    pageSize: PROJECT_LIST_PAGE_MAX,
    maxPages: PROJECT_OPTION_PAGES_MAX,
    getTotalCount: (rows) => rows[0]?.TotalCount,
    fetchPage: (page) =>
      listProjects(
        { q: undefined, sort: "ProjectName", dir: "asc", view: undefined, page },
        actorUserId,
        {},
        PROJECT_LIST_PAGE_MAX,
      ),
  });
});

export const listProjectOptions = cache(async (actorUserId: number): Promise<ProjectOption[]> => {
  const rows = await execProc("usp_Project_ListOptions", { ActorUserId: actorUserId });
  return rows.map((raw) => {
    const row = projectOptionRowSchema.parse(raw);
    return { id: row.ProjectId, name: row.ProjectName, access: row.ActorAccess };
  });
});

export async function updateProject(
  input: UpdateProjectInput,
  actorUserId: number,
): Promise<ProjectRow> {
  const parsed = updateProjectInput.parse(input);
  const rows = await execProc<ProjectRow>("usp_Project_Update", {
    ProjectId: parsed.projectId,
    ...toProcParams(parsed),
    /** Create replaces the set whenever it is sent; a full-row update needs telling apart
     *  "the field was shown and emptied" from "the field was never shown". */
    ObjectiveAlignmentSet: parsed.objectiveAlignment == null ? 0 : 1,
    RowVer: parsed.rowVer,
    ActorUserId: actorUserId,
  });
  return projectRowSchema.parse(rows[0]);
}

export async function deleteProject(
  projectId: number,
  rowVer: number,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_Project_Delete", {
    ProjectId: projectId,
    RowVer: rowVer,
    ActorUserId: actorUserId,
  });
}

/** Type-ahead search (req 0.2): prefix match on ProjectName, max 20 rows. */
export async function searchProjects(
  prefix: string,
  actorUserId: number,
): Promise<ProjectSearchRow[]> {
  const rows = await execProc<ProjectSearchRow>("usp_Project_Search", {
    Prefix: prefix,
    ActorUserId: actorUserId,
  });
  return rows.map((r) => projectSearchRowSchema.parse(r));
}
