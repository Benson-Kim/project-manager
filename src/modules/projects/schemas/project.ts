import { z } from "zod";
import type { ListSort } from "@/lib/list-params";
import { LOOKUP_LABEL_MAX } from "@/lib/lookup-lists";
import { actorAccessSchema } from "@/lib/auth/actor-access";
import { ACCESS_LEVELS } from "@/lib/auth/types";
import { projectGovernanceModeColumn } from "@/modules/governance/schemas/settings";
import { PROGRESS_ROLLUP_MODES } from "@/modules/key-deliverables/schemas/wbs";
import { WORKING_DAYS_MODES } from "@/modules/key-deliverables/schemas/work-calendar";

/** Live projects one non-Admin may have created; usp_Project_AssertCreateRoom enforces it. */
export const ACTIVE_PROJECT_LIMIT = 200;

/**
 * Project (app.Project ← tblProjectFramework) — zod contracts for the
 * database-schema-and-procs module (#3). Row schema mirrors the SELECT shape of
 * usp_Project_{Create,GetById,List,Update} exactly; the driver returns
 * DATETIME2 as Date, BIT as boolean and CAST(RowVer AS BIGINT) as a
 * string/number (coerced to number here).
 */
export const rowVerSchema = z.coerce.number().int().nonnegative();

/**
 * The labels a project is aligned to, as usp_Project_{Create,GetById,Update} return them:
 * one FOR JSON column, NULL when the project is aligned to none. List rows leave the column
 * out — the datasheet does not show the set — and come back undefined, which is how a caller
 * tells "none" from "not read".
 */
const objectiveAlignmentColumn = z
  .preprocess(
    (raw) => (typeof raw === "string" && raw !== "" ? (JSON.parse(raw) as unknown) : raw),
    z.array(z.object({ label: z.string() })).nullish(),
  )
  .transform((rows) => (rows === undefined ? undefined : (rows ?? []).map((row) => row.label)));

export const projectRowSchema = z.object({
  ProjectId: z.number().int(),
  ProjectName: z.string(),
  ProjectManager: z.string().nullable(),
  BusinessAnalyst: z.string().nullable(),
  ProjectDocs: z.string().nullable(),
  ProjectSponsor: z.string().nullable(),
  ProjectManagerPersonId: z.number().int().positive().nullish(),
  BusinessAnalystPersonId: z.number().int().positive().nullish(),
  ProjectSponsorPersonId: z.number().int().positive().nullish(),
  ProjectManagerPersonName: z.string().nullish(),
  BusinessAnalystPersonName: z.string().nullish(),
  ProjectSponsorPersonName: z.string().nullish(),
  DateOfProject: z.date().nullable(),
  ProblemStatement: z.string().nullable(),
  CurrentState: z.string().nullable(),
  FutureState: z.string().nullable(),
  UserImpact: z.string().nullable(),
  Mandate: z.string().nullable(),
  ProjectStatusCom: z.string().nullable(),
  ExistBusMod: z.string().nullable(),
  A1: z.boolean(),
  DA: z.boolean(),
  DAS: z.boolean(),
  DO: z.boolean(),
  FinancingSource: z.string().nullable(),
  FinancingCost: z.number().nullable(),
  RecurrentCost: z.number().nullable(),
  PurchaseEquipment: z.boolean(),
  EquipmentNotes: z.string().nullable(),
  StartDate: z.date().nullable(),
  EndDate: z.date().nullable(),
  SimilarProject: z.boolean(),
  ProjectPriority: z.string().nullable(),
  EstimatedCompletionDate: z.date().nullable(),
  ProjectStatus: z.string().nullable(),
  ProjectPhase: z.string().nullable(),
  RiskLevel: z.string().nullable(),
  PoRequisitionStatus: z.string().nullable(),
  RequisitionStatus: z.string().nullable(),
  /** The business case and the scope (client updates 2026-11-03): rich text, as written. */
  DoNothing: z.string().nullable(),
  AlternativeSolutions: z.string().nullable(),
  ExpectedBenefits: z.string().nullable(),
  SuccessMetrics: z.string().nullable(),
  /** Prose in practice ("18 months", "1.4x by the next financial year"), so text, not a number. */
  EstimatedRoi: z.string().nullable(),
  ProjectScope: z.string().nullable(),
  KeyDependencies: z.string().nullable(),
  ObjectiveAlignment: objectiveAlignmentColumn,
  /**
   * Governance (migration 116). A row read by a proc that does not select these columns counts as
   * Standard with nothing set, so the extra surfaces stay hidden rather than the parse failing.
   */
  GovernanceMode: projectGovernanceModeColumn,
  ProjectCode: z.string().nullable().optional(),
  TailoringNotes: z.string().nullable().optional(),
  /** The work breakdown's sticky note (ADR-0052). usp_Project_GetById only; written by
   *  usp_KeyDeliverable_SetPlanNote, never by the project form. */
  PlanNote: z.string().nullable().optional(),
  /** Schedule settings (migration 131); optional, so a row from a proc without them parses. */
  ProgressRollupMode: z.enum(PROGRESS_ROLLUP_MODES).optional(),
  WorkingDaysMode: z.enum(WORKING_DAYS_MODES).optional(),
  WorkweekMask: z.number().int().min(1).max(127).optional(),
  /** A starting point for new projects (migration 138): usp_Project_{GetById,List} only. */
  IsTemplate: z.boolean().optional(),
  CreatedAtUtc: z.date(),
  UpdatedAtUtc: z.date().nullable(),
  RowVer: rowVerSchema,
});

export type ProjectRow = z.infer<typeof projectRowSchema>;

export const projectListRowSchema = projectRowSchema.extend({
  TotalCount: z.number().int(),
  ActorAccess: actorAccessSchema,
});

export type ProjectListRow = z.infer<typeof projectListRowSchema>;

/** Search-result shape of usp_Project_Search (type-ahead, req 0.2). */
export const projectSearchRowSchema = z.object({
  ProjectId: z.number().int(),
  ProjectName: z.string(),
  RowVer: rowVerSchema,
});

export type ProjectSearchRow = z.infer<typeof projectSearchRowSchema>;

export const createProjectInput = z.object({
  projectName: z.string().trim().min(1).max(255),
  projectManager: z.string().trim().max(255).nullish(),
  businessAnalyst: z.string().trim().max(255).nullish(),
  projectDocs: z.string().nullish(),
  projectSponsor: z.string().trim().max(255).nullish(),
  projectManagerPersonId: z.number().int().positive().nullish(),
  businessAnalystPersonId: z.number().int().positive().nullish(),
  projectSponsorPersonId: z.number().int().positive().nullish(),
  dateOfProject: z.coerce.date().nullish(),
  problemStatement: z.string().nullish(),
  currentState: z.string().nullish(),
  futureState: z.string().nullish(),
  userImpact: z.string().nullish(),
  mandate: z.string().nullish(),
  projectStatusCom: z.string().nullish(),
  existBusMod: z.string().trim().max(255).nullish(),
  a1: z.boolean().default(false),
  da: z.boolean().default(false),
  das: z.boolean().default(false),
  do: z.boolean().default(false),
  financingSource: z.string().trim().max(255).nullish(),
  financingCost: z.number().nullish(),
  recurrentCost: z.number().nullish(),
  purchaseEquipment: z.boolean().default(false),
  equipmentNotes: z.string().nullish(),
  startDate: z.coerce.date().nullish(),
  endDate: z.coerce.date().nullish(),
  similarProject: z.boolean().default(false),
  projectPriority: z.string().trim().max(50).nullish(),
  estimatedCompletionDate: z.coerce.date().nullish(),
  projectStatus: z.string().trim().max(50).nullish(),
  projectPhase: z.string().trim().max(50).nullish(),
  riskLevel: z.string().trim().max(50).nullish(),
  poRequisitionStatus: z.string().trim().max(50).nullish(),
  requisitionStatus: z.string().trim().max(50).nullish(),
  doNothing: z.string().nullish(),
  alternativeSolutions: z.string().nullish(),
  expectedBenefits: z.string().nullish(),
  successMetrics: z.string().nullish(),
  estimatedRoi: z.string().trim().max(255).nullish(),
  projectScope: z.string().nullish(),
  keyDependencies: z.string().nullish(),
  /** The strategic objectives, replaced as a set. null leaves the project's own set alone:
   *  a write that never showed the field (a datasheet cell edit) must not clear it. */
  objectiveAlignment: z.array(z.string().trim().max(LOOKUP_LABEL_MAX)).nullish(),
  /** Omitted keeps the stored setting (update) or takes the default (create). */
  progressRollupMode: z.enum(PROGRESS_ROLLUP_MODES).optional(),
  workingDaysMode: z.enum(WORKING_DAYS_MODES).optional(),
});

/** What callers may pass (defaults still optional). */
export type CreateProjectInput = z.input<typeof createProjectInput>;
/** What the schema guarantees after parsing (defaults applied). */
export type CreateProjectParsed = z.infer<typeof createProjectInput>;

export const updateProjectInput = createProjectInput.extend({
  projectId: z.number().int().positive(),
  rowVer: rowVerSchema,
});

export type UpdateProjectInput = z.input<typeof updateProjectInput>;
export type UpdateProjectParsed = z.infer<typeof updateProjectInput>;

export const deleteProjectInput = z.object({
  projectId: z.coerce.number().int().positive(),
  rowVer: rowVerSchema,
});

export type DeleteProjectInput = z.input<typeof deleteProjectInput>;

/** Module filter params (URL ⇄ usp_Project_List @Status/@Priority). */
export const projectFiltersSchema = z.object({
  status: z.string().trim().max(50).optional(),
  priority: z.string().trim().max(50).optional(),
});

export type ProjectFilters = z.infer<typeof projectFiltersSchema>;

/**
 * Project team (app.ProjectAssignee — req 0.3, ADR-0021). Role is the title shown in the
 * team; AccessLevel is what a member linked to a user account may do in this project.
 * Mirrors CK_ProjectAssignee_Role.
 */
/**
 * A team member's title: a label of the managed list 'project-assignee.title'
 * (migration 021, ADR-0024) — display only; access comes from the level and
 * the person's overrides. The proc checks it against the live list.
 */
const assigneeTitle = z.string().trim().min(1).max(LOOKUP_LABEL_MAX);

export const projectAssigneeRowSchema = z.object({
  ProjectAssigneeId: z.number().int(),
  ProjectId: z.number().int(),
  Role: z.string(),
  PersonName: z.string(),
  UserId: z.number().int().nullable(),
  /** The directory entry for this member, when the list proc returns it; it grants nothing. */
  PersonId: z.number().int().positive().nullish(),
  AccessLevel: z.enum(ACCESS_LEVELS),
  IsExternal: z.coerce.boolean().optional().default(false),
  CreatedAtUtc: z.date(),
  UpdatedAtUtc: z.date().nullable(),
  RowVer: rowVerSchema,
});

export type ProjectAssigneeRow = z.infer<typeof projectAssigneeRowSchema>;

export const assigneeInput = z.object({
  role: assigneeTitle,
  personName: z.string().trim().min(1).max(255),
  userId: z.number().int().positive().nullish(),
  /** The member's directory entry, kept through a save; access still comes from the level. */
  personId: z.number().int().positive().nullish(),
  /** Ignored for rows without a user account: they grant nothing (stored as Viewer). */
  accessLevel: z.enum(ACCESS_LEVELS),
  isExternal: z.boolean().default(false),
});

export const setProjectAssigneesInput = z.object({
  projectId: z.coerce.number().int().positive(),
  assignees: z.array(assigneeInput).max(100),
});

export type SetProjectAssigneesInput = z.input<typeof setProjectAssigneesInput>;
export type SetProjectAssigneesParsed = z.infer<typeof setProjectAssigneesInput>;

/** The orders usp_Project_List applies (ADR-0016); the proc's own by default. */
export const PROJECT_SORT: ListSort = {
  columns: [
    "ProjectName",
    "DateOfProject",
    "StartDate",
    "EndDate",
    "ProjectStatus",
    "ProjectPhase",
    "ProjectPriority",
    "ProjectManager",
  ],
  default: null,
};
