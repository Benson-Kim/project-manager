import { execProc } from "@/lib/db";
import { DEFAULT_PAGE_SIZE, toProcListParams, type ListParams } from "@/lib/list-params";
import {
  createStakeholderInput,
  placeStakeholderInput,
  stakeholderListRowSchema,
  stakeholderMatrixRowSchema,
  stakeholderPlaceRowSchema,
  stakeholderRowSchema,
  stakeholderUsageRowSchema,
  updateStakeholderInput,
  type CreateStakeholderInput,
  type CreateStakeholderParsed,
  type PlaceStakeholderInput,
  type StakeholderFilters,
  type StakeholderListRow,
  type StakeholderMatrixRow,
  type StakeholderPlaceRow,
  type StakeholderRow,
  type StakeholderUsage,
  type UpdateStakeholderInput,
} from "../schemas/stakeholder";

/**
 * Stakeholder repository — stored procedures only , every row
 * zod-parsed at the boundary (STANDARDS §2.5), list params forwarded 1:1
 * .
 */

function toProcParams(input: CreateStakeholderParsed) {
  return {
    ProjectId: input.projectId,
    FirstName: input.firstName,
    LastName: input.lastName ?? null,
    DepartmentOrganization: input.departmentOrganization ?? null,
    ProjectRole: input.projectRole ?? null,
    RoleDescription: input.roleDescription ?? null,
    PhoneNumber: input.phoneNumber ?? null,
    PhoneExt: input.phoneExt ?? null,
    Mobile: input.mobile ?? null,
    EmailAddress: input.emailAddress ?? null,
    PhysicalLocation: input.physicalLocation ?? null,
    OrgTitle: input.orgTitle ?? null,
    CommunicationPreference: input.communicationPreference ?? null,
    EngagementLevel: input.engagementLevel ?? null,
    CommunicationPurpose: input.communicationPurpose ?? null,
    KeyMessageStrategy: input.keyMessageStrategy ?? null,
    CommunicationFrequency: input.communicationFrequency ?? null,
    AdditionalNotes: input.additionalNotes ?? null,
    Power: input.power ?? null,
    Interest: input.interest ?? null,
    Stance: input.stance ?? null,
  };
}

export async function createStakeholder(
  input: CreateStakeholderInput,
  actorUserId: number,
): Promise<StakeholderRow> {
  const parsed = createStakeholderInput.parse(input);
  const rows = await execProc<StakeholderRow>("usp_Stakeholder_Create", {
    ...toProcParams(parsed),
    ...(parsed.personId ? { PersonId: parsed.personId } : {}),
    ActorUserId: actorUserId,
  });
  return stakeholderRowSchema.parse(rows[0]);
}

export async function getStakeholderById(
  stakeholderId: number,
  actorUserId: number,
): Promise<StakeholderRow> {
  const rows = await execProc<StakeholderRow>("usp_Stakeholder_GetById", {
    StakeholderId: stakeholderId,
    ActorUserId: actorUserId,
  });
  return stakeholderRowSchema.parse(rows[0]);
}

export async function listStakeholders(
  params: ListParams,
  actorUserId: number,
  filters: StakeholderFilters = {},
  pageSize: number = DEFAULT_PAGE_SIZE,
): Promise<StakeholderListRow[]> {
  const rows = await execProc<StakeholderListRow>("usp_Stakeholder_List", {
    ActorUserId: actorUserId,
    ProjectId: filters.project ?? null,
    EngagementLevel: filters.engagement ?? null,
    ...toProcListParams(params, pageSize),
  });
  return rows.map((r) => stakeholderListRowSchema.parse(r));
}

export async function updateStakeholder(
  input: UpdateStakeholderInput,
  actorUserId: number,
): Promise<StakeholderRow> {
  const parsed = updateStakeholderInput.parse(input);
  const rows = await execProc<StakeholderRow>("usp_Stakeholder_Update", {
    StakeholderId: parsed.stakeholderId,
    ...toProcParams(parsed),
    RowVer: parsed.rowVer,
    ActorUserId: actorUserId,
  });
  return stakeholderRowSchema.parse(rows[0]);
}

export async function placeStakeholder(
  input: PlaceStakeholderInput,
  actorUserId: number,
): Promise<StakeholderPlaceRow> {
  const parsed = placeStakeholderInput.parse(input);
  const rows = await execProc<StakeholderPlaceRow>("usp_Stakeholder_Place", {
    StakeholderId: parsed.stakeholderId,
    Power: parsed.power,
    Interest: parsed.interest,
    RowVer: parsed.rowVer,
    ActorUserId: actorUserId,
  });
  return stakeholderPlaceRowSchema.parse(rows[0]);
}

/** One project's whole register for the matrix; places are per project. */
export async function getStakeholderMatrix(
  projectId: number,
  actorUserId: number,
): Promise<StakeholderMatrixRow[]> {
  const rows = await execProc<StakeholderMatrixRow>("usp_Stakeholder_Matrix", {
    ProjectId: projectId,
    ActorUserId: actorUserId,
  });
  return rows.map((r) => stakeholderMatrixRowSchema.parse(r));
}

export async function deleteStakeholder(
  stakeholderId: number,
  rowVer: number,
  actorUserId: number,
  reassignToStakeholderId: number | null = null,
): Promise<void> {
  await execProc("usp_Stakeholder_Delete", {
    StakeholderId: stakeholderId,
    RowVer: rowVer,
    ActorUserId: actorUserId,
    ReassignToStakeholderId: reassignToStakeholderId,
  });
}

/** Where a stakeholder is named, by register, so deleting it can say what would be left behind. */
export async function getStakeholderUsage(
  stakeholderId: number,
  actorUserId: number,
): Promise<StakeholderUsage[]> {
  const rows = await execProc("usp_Stakeholder_GetUsage", {
    ActorUserId: actorUserId,
    StakeholderId: stakeholderId,
  });
  return rows
    .map((row) => stakeholderUsageRowSchema.parse(row))
    .filter((row) => row.usageCount > 0);
}

const EXPORT_PAGE_SIZE = 100;
const EXPORT_MAX_PAGES = 100;

/** Every stakeholder on a project, read in pages the list proc allows (it caps a page at 100). */
export async function listStakeholdersForExport(
  actorUserId: number,
  projectId: number,
): Promise<StakeholderListRow[]> {
  const all: StakeholderListRow[] = [];
  for (let page = 1; page <= EXPORT_MAX_PAGES; page++) {
    const rows = await listStakeholders(
      { q: undefined, page, dir: "asc" },
      actorUserId,
      { project: projectId },
      EXPORT_PAGE_SIZE,
    );
    all.push(...rows);
    if (rows.length < EXPORT_PAGE_SIZE) break;
  }
  return all;
}
