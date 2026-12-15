import { execProc } from "@/lib/db";
import {
  baselineItemRowSchema,
  baselineRowSchema,
  captureBaselineInput,
  deleteBaselineInput,
  readBaselineInput,
  type BaselineItem,
  type BaselineRow,
  type CaptureBaselineInput,
  type DeleteBaselineInput,
  type ReadBaselineInput,
} from "../schemas/baseline";

/**
 * Baselines (migration 131) — stored procedures only, every row zod-parsed at the boundary. The
 * procs check access, so a project or baseline id the actor may not reach is refused there.
 */

export async function listBaselines(
  projectId: number,
  actorUserId: number,
): Promise<BaselineRow[]> {
  const rows = await execProc<BaselineRow>("usp_ProjectBaseline_List", {
    ProjectId: projectId,
    ActorUserId: actorUserId,
  });
  return rows.map((r) => baselineRowSchema.parse(r));
}

export async function captureBaseline(
  input: CaptureBaselineInput,
  actorUserId: number,
): Promise<BaselineRow> {
  const parsed = captureBaselineInput.parse(input);
  const rows = await execProc<BaselineRow>("usp_ProjectBaseline_Capture", {
    ProjectId: parsed.projectId,
    Name: parsed.name,
    ActorUserId: actorUserId,
  });
  return baselineRowSchema.parse(rows[0]);
}

/** Deletes the baseline and answers with its project's baselines that are left. */
export async function deleteBaseline(
  input: DeleteBaselineInput,
  actorUserId: number,
): Promise<{ projectId: number; baselines: BaselineRow[] }> {
  const parsed = deleteBaselineInput.parse(input);
  const rows = await execProc<{ ProjectId: number }>("usp_ProjectBaseline_Delete", {
    ProjectBaselineId: parsed.baselineId,
    RowVer: parsed.rowVer,
    ActorUserId: actorUserId,
  });
  const projectId = rows[0]?.ProjectId;
  if (typeof projectId !== "number")
    throw new Error("usp_ProjectBaseline_Delete returned no ProjectId");
  return { projectId, baselines: await listBaselines(projectId, actorUserId) };
}

export async function getBaselineItems(
  input: ReadBaselineInput,
  actorUserId: number,
): Promise<BaselineItem[]> {
  const parsed = readBaselineInput.parse(input);
  const rows = await execProc<Record<string, unknown>>("usp_ProjectBaseline_GetById", {
    ProjectBaselineId: parsed.baselineId,
    ActorUserId: actorUserId,
  });
  return rows.map((r) => baselineItemRowSchema.parse(r));
}
