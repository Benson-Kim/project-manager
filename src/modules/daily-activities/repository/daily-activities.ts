import { execProc, execProcSets } from "@/lib/db";
import { uploadsQuotaBytes } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { DEFAULT_PAGE_SIZE, toProcListParams, type ListParams } from "@/lib/list-params";
import { sanitizeRichText } from "@/lib/rich-text/sanitize";
import { personRef } from "@/modules/people/schemas/person-ref";
import {
  createDailyActivityInput,
  dailyActivityListRowSchema,
  dailyActivityRowSchema,
  hundredthsText,
  setDailyActivityProjectInput,
  toLinkOptions,
  updateDailyActivityInput,
  type CreateDailyActivityInput,
  type DailyActivityLinkOptions,
  type CreateDailyActivityParsed,
  type DailyActivityListRow,
  type DailyActivityRow,
  type SetDailyActivityProjectInput,
  type UpdateDailyActivityInput,
} from "../schemas/daily-activity";

/** Module-specific filter params forwarded to usp_DailyActivity_List. */
export interface DailyActivityListFilters {
  activityStatusId?: number | null;
  taskType?: string | null;
  /** Only project-less activities (the cross-project page's "No project" filter). */
  withoutProject?: boolean;
}

/**
 * Daily Activity repository — stored procedures only , zod row
 * parsing (STANDARDS §2.5), list params forwarded 1:1 .
 */

function toProcParams(input: CreateDailyActivityParsed) {
  const requester = personRef(input.requesterPersonId, input.requester);
  const assignedTo = personRef(input.assignedToPersonId, input.assignedTo);
  return {
    ActivityStatusId: input.activityStatusId ?? null,
    Requester: requester.text,
    Task: input.task ?? null,
    MyActivity: input.myActivity ?? null,
    ActivityDate: input.activityDate ?? null,
    Comments: input.comments ?? null,
    RequestDate: input.requestDate ?? null,
    Status: null, // legacy free-text column — excluded from usp_DailyActivity_Update SET clause; preserved as-is in DB
    CompleteDate: input.completeDate ?? null,
    ContactMethod: input.contactMethod ?? null,
    TimeSpent: hundredthsText(input.timeSpent),
    AssignedTo: assignedTo.text,
    TaskType: input.taskType ?? null,
    Progress: input.progress ?? null,
    KeyDeliverableId: input.keyDeliverableId ?? null,
    BoardCardId: input.boardCardId ?? null,
    FinancialLineId: input.financialLineId ?? null,
    IsBillable: input.isBillable ?? false,
    HourlyRateSnapshot: hundredthsText(input.hourlyRateSnapshot),
    AssignedToPersonId: assignedTo.personId,
    RequesterPersonId: requester.personId,
  };
}

function cleanActivity<T extends { Comments: string | null }>(row: T): T {
  return {
    ...row,
    Comments: row.Comments ? sanitizeRichText(row.Comments) || null : null,
  };
}

export async function createDailyActivity(
  input: CreateDailyActivityInput,
  actorUserId: number,
): Promise<DailyActivityRow> {
  const parsed = createDailyActivityInput.parse(input);
  const rows = await execProc<DailyActivityRow>("usp_DailyActivity_Create", {
    ProjectId: parsed.projectId,
    ...toProcParams(parsed),
    ActorUserId: actorUserId,
  });
  return cleanActivity(dailyActivityRowSchema.parse(rows[0]));
}

export async function getDailyActivityById(
  dailyActivityId: number,
  actorUserId: number,
): Promise<DailyActivityRow> {
  const rows = await execProc<DailyActivityRow>("usp_DailyActivity_GetById", {
    DailyActivityId: dailyActivityId,
    ActorUserId: actorUserId,
  });
  if (!rows[0]) throw new AppError("NOT_FOUND", "DailyActivity not found");
  return cleanActivity(dailyActivityRowSchema.parse(rows[0]));
}

export async function listDailyActivities(
  params: ListParams,
  actorUserId: number,
  projectId: number | null = null,
  pageSize: number = DEFAULT_PAGE_SIZE,
  filters: DailyActivityListFilters = {},
): Promise<DailyActivityListRow[]> {
  const rows = await execProc<DailyActivityListRow>("usp_DailyActivity_List", {
    ActorUserId: actorUserId,
    ProjectId: projectId,
    ...toProcListParams(params, pageSize),
    ActivityStatusId: filters.activityStatusId ?? null,
    TaskType: filters.taskType ?? null,
    WithoutProject: filters.withoutProject ?? false,
  });
  return rows.map((r) => cleanActivity(dailyActivityListRowSchema.parse(r)));
}

export async function updateDailyActivity(
  input: UpdateDailyActivityInput,
  actorUserId: number,
): Promise<DailyActivityRow> {
  const parsed = updateDailyActivityInput.parse(input);
  const rows = await execProc<DailyActivityRow>("usp_DailyActivity_Update", {
    DailyActivityId: parsed.dailyActivityId,
    ProjectId: parsed.projectId,
    ...toProcParams(parsed),
    // A move takes the activity's attachments along; they must fit the new project's quota.
    QuotaBytes: uploadsQuotaBytes(),
    RowVer: parsed.rowVer,
    ActorUserId: actorUserId,
  });
  return cleanActivity(dailyActivityRowSchema.parse(rows[0]));
}

export async function setDailyActivityProject(
  input: SetDailyActivityProjectInput,
  actorUserId: number,
): Promise<DailyActivityRow> {
  const parsed = setDailyActivityProjectInput.parse(input);
  const rows = await execProc<DailyActivityRow>("usp_DailyActivity_SetProject", {
    DailyActivityId: parsed.dailyActivityId,
    RowVer: parsed.rowVer,
    ProjectId: parsed.projectId,
    QuotaBytes: uploadsQuotaBytes(),
    ActorUserId: actorUserId,
  });
  return cleanActivity(dailyActivityRowSchema.parse(rows[0]));
}

/** The WBS items, board cards and budget lines of one project that time can be logged against. */
export async function listDailyActivityLinkOptions(
  projectId: number,
  actorUserId: number,
): Promise<DailyActivityLinkOptions> {
  const sets = await execProcSets("usp_DailyActivityLink_ListOptions", {
    ProjectId: projectId,
    ActorUserId: actorUserId,
  });
  return toLinkOptions(sets);
}

export async function deleteDailyActivity(
  dailyActivityId: number,
  rowVer: number,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_DailyActivity_Delete", {
    DailyActivityId: dailyActivityId,
    RowVer: rowVer,
    ActorUserId: actorUserId,
  });
}
