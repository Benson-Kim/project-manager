import { execProc } from "@/lib/db";
import {
  governanceSettingsRowSchema,
  presetResultRowSchema,
  projectGovernanceRowSchema,
  type GovernanceSettings,
  type PresetResult,
  type ProjectGovernance,
  type SetProjectGovernanceModeParsed,
  type UpdateGovernanceSettingsParsed,
} from "../schemas/settings";

/**
 * Governance repository (ADR-0002) — stored procedures only, every row zod-parsed at the boundary.
 * Each function takes already-parsed input and never re-parses it. The procs decide who may write:
 * the settings and the presets are Admin only, and a project's mode needs its Manager.
 */

export async function getGovernanceSettings(actorUserId: number): Promise<GovernanceSettings> {
  const rows = await execProc("usp_GovernanceSettings_Get", { ActorUserId: actorUserId });
  return governanceSettingsRowSchema.parse(rows[0]);
}

export async function updateGovernanceSettings(
  input: UpdateGovernanceSettingsParsed,
  actorUserId: number,
): Promise<GovernanceSettings> {
  const rows = await execProc("usp_GovernanceSettings_Update", {
    DefaultGovernanceMode: input.defaultGovernanceMode,
    DocumentPrefix: input.documentPrefix,
    DocumentNumberPattern: input.documentNumberPattern,
    DocumentLinkBase: input.documentLinkBase,
    ReportFooterNotice: input.reportFooterNotice,
    IncludeOverviewAdviceByDefault: input.includeOverviewAdviceByDefault,
    RowVer: input.rowVer,
    ActorUserId: actorUserId,
  });
  return governanceSettingsRowSchema.parse(rows[0]);
}

/** Adds the PRINCE2 labels the dropdown lists are missing. Nothing already there is touched. */
export async function applyPrince2Presets(actorUserId: number): Promise<PresetResult[]> {
  const rows = await execProc("usp_Governance_ApplyPrince2Presets", { ActorUserId: actorUserId });
  return rows.map((row) => presetResultRowSchema.parse(row));
}

export async function setProjectGovernanceMode(
  input: SetProjectGovernanceModeParsed,
  actorUserId: number,
): Promise<ProjectGovernance> {
  const rows = await execProc("usp_Project_SetGovernanceMode", {
    ProjectId: input.projectId,
    GovernanceMode: input.governanceMode,
    ProjectCode: input.projectCode ?? null,
    TailoringNotes: input.tailoringNotes ?? null,
    RowVer: input.rowVer,
    ActorUserId: actorUserId,
  });
  return projectGovernanceRowSchema.parse(rows[0]);
}
