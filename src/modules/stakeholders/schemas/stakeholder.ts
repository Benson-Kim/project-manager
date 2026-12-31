import { z } from "zod";
import type { ListSort } from "@/lib/list-params";
import { actorAccessFields } from "@/lib/auth/actor-access";
import { listValue, type LookupListKey } from "@/lib/lookup-lists";
import { rowVerSchema } from "@/lib/schemas/row-ver";
import { STANCES } from "../matrix";

const score = z.number().int().min(0).max(100);

/**
 * Stakeholder (app.Stakeholder ← tblStakeholders) — zod contracts for the
 * stakeholders module (#6). Row schema mirrors the SELECT shape of
 * usp_Stakeholder_{Create,GetById,List,Update} exactly.
 */

/**
 * Dropdown lists (req row 70; ADR-0022 — migration 018 replaced the CHECK constraints).
 * The communication plan's two came with migration 054 (BL34).
 */
export const STAKEHOLDER_LISTS = [
  "stakeholder.communication-preference",
  "stakeholder.engagement-level",
  "stakeholder.communication-purpose",
  "stakeholder.communication-frequency",
] as const satisfies readonly LookupListKey[];

export const stakeholderRowSchema = z.object({
  StakeholderId: z.number().int(),
  ProjectId: z.number().int(),
  FirstName: z.string(),
  LastName: z.string().nullable(),
  DepartmentOrganization: z.string().nullable(),
  ProjectRole: z.string().nullable(),
  RoleDescription: z.string().nullable(),
  PhoneNumber: z.string().nullable(),
  PhoneExt: z.string().nullable(),
  Mobile: z.string().nullable(),
  EmailAddress: z.string().nullable(),
  PhysicalLocation: z.string().nullable(),
  OrgTitle: z.string().nullable(),
  CommunicationPreference: z.string().nullable(),
  EngagementLevel: z.string().nullable(),
  CommunicationPurpose: z.string().nullable(),
  KeyMessageStrategy: z.string().nullable(),
  CommunicationFrequency: z.string().nullable(),
  AdditionalNotes: z.string().nullable(),
  Power: z.number().int().nullable(),
  Interest: z.number().int().nullable(),
  Stance: z.enum(STANCES).nullable(),
  CreatedAtUtc: z.date(),
  UpdatedAtUtc: z.date().nullable(),
  RowVer: rowVerSchema,
  PersonId: z.number().int().positive().nullish(),
});

export type StakeholderRow = z.infer<typeof stakeholderRowSchema>;

export const teamCandidatesInput = z.object({ projectId: z.coerce.number().int().positive() });

export const teamMemberStakeholderInput = teamCandidatesInput.extend({
  personId: z.coerce.number().int().positive(),
});

export const stakeholderListRowSchema = stakeholderRowSchema.extend({
  TotalCount: z.number().int(),
  ...actorAccessFields,
});

export type StakeholderListRow = z.infer<typeof stakeholderListRowSchema>;

export const createStakeholderInput = z.object({
  projectId: z.coerce.number().int().positive(),
  firstName: z.string().trim().min(1).max(255),
  lastName: z.string().trim().max(255).nullish(),
  departmentOrganization: z.string().trim().max(255).nullish(),
  projectRole: z.string().trim().max(255).nullish(),
  roleDescription: z.string().trim().max(255).nullish(),
  phoneNumber: z.string().trim().max(255).nullish(),
  phoneExt: z.string().trim().max(255).nullish(),
  mobile: z.string().trim().max(255).nullish(),
  emailAddress: z.string().trim().max(255).nullish(),
  physicalLocation: z.string().trim().max(255).nullish(),
  orgTitle: z.string().trim().max(255).nullish(),
  communicationPreference: listValue.nullish(),
  engagementLevel: listValue.nullish(),
  communicationPurpose: listValue.nullish(),
  keyMessageStrategy: z.string().nullish(),
  communicationFrequency: listValue.nullish(),
  additionalNotes: z.string().nullish(),
  power: score.nullish(),
  interest: score.nullish(),
  stance: z.enum(STANCES).nullish(),
  personId: z.number().int().positive().nullish(),
});

export type CreateStakeholderInput = z.input<typeof createStakeholderInput>;
export type CreateStakeholderParsed = z.infer<typeof createStakeholderInput>;

/** The proc writes every column, so an update names the place and stance even when they are empty. */
export const updateStakeholderInput = createStakeholderInput.omit({ personId: true }).extend({
  stakeholderId: z.coerce.number().int().positive(),
  rowVer: rowVerSchema,
  power: score.nullable(),
  interest: score.nullable(),
  stance: z.enum(STANCES).nullable(),
});

export type UpdateStakeholderInput = z.input<typeof updateStakeholderInput>;
export type UpdateStakeholderParsed = z.infer<typeof updateStakeholderInput>;

/** One mentioned person, read for the overview a mention opens. */
export const mentionedStakeholderInput = z.object({
  stakeholderId: z.coerce.number().int().positive(),
});

export const deleteStakeholderInput = z
  .object({
    stakeholderId: z.coerce.number().int().positive(),
    rowVer: rowVerSchema,
    /** Who takes the work that names this stakeholder; required by the proc when there is any. */
    reassignToStakeholderId: z.coerce.number().int().positive().nullish(),
  })
  .refine((input) => input.reassignToStakeholderId !== input.stakeholderId, {
    message: "Pick someone else",
    path: ["reassignToStakeholderId"],
  });

/** Where a stakeholder is named before it is deleted, one row per register. */
export const stakeholderUsageInput = z.object({
  stakeholderId: z.coerce.number().int().positive(),
  projectId: z.coerce.number().int().positive(),
});

export const stakeholderUsageRowSchema = z
  .object({ EntityName: z.string(), UsageCount: z.coerce.number().int().nonnegative() })
  .transform((row) => ({ entityName: row.EntityName, usageCount: row.UsageCount }));

export type StakeholderUsage = z.output<typeof stakeholderUsageRowSchema>;

export type DeleteStakeholderInput = z.input<typeof deleteStakeholderInput>;

/** A move on the matrix: usp_Stakeholder_Place sets power and interest only. */
export const placeStakeholderInput = z.object({
  stakeholderId: z.coerce.number().int().positive(),
  power: score,
  interest: score,
  rowVer: rowVerSchema,
});

export type PlaceStakeholderInput = z.input<typeof placeStakeholderInput>;

export const stakeholderPlaceRowSchema = z.object({
  StakeholderId: z.number().int(),
  Power: score,
  Interest: score,
  UpdatedAtUtc: z.date(),
  RowVer: rowVerSchema,
});

export type StakeholderPlaceRow = z.infer<typeof stakeholderPlaceRowSchema>;

/** One row of usp_Stakeholder_Matrix: a project's whole register, placed or not. */
export const stakeholderMatrixRowSchema = z.object({
  StakeholderId: z.number().int(),
  FirstName: z.string(),
  LastName: z.string().nullable(),
  ProjectRole: z.string().nullable(),
  Stance: z.enum(STANCES).nullable(),
  Power: z.number().int().nullable(),
  Interest: z.number().int().nullable(),
  KeyMessageStrategy: z.string().nullable(),
  RowVer: rowVerSchema,
});

export type StakeholderMatrixRow = z.infer<typeof stakeholderMatrixRowSchema>;

/** Module filter params (URL ⇄ usp_Stakeholder_List @ProjectId/@EngagementLevel). */
export const stakeholderFiltersSchema = z.object({
  project: z.coerce.number().int().positive().optional(),
  engagement: listValue.min(1).optional(),
});

export type StakeholderFilters = z.infer<typeof stakeholderFiltersSchema>;

/** The orders usp_Stakeholder_List applies (ADR-0016); the proc's own by default. */
export const STAKEHOLDER_SORT: ListSort = {
  columns: ["LastName", "FirstName", "ProjectRole", "EngagementLevel"],
  default: null,
};
