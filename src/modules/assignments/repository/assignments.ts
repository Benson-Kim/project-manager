import { cache } from "react";
import { execProc, execProcSets } from "@/lib/db";
import {
  assignmentRowSchema,
  listMyAssignmentsInput,
  type Assignment,
  type ListMyAssignmentsInput,
} from "../schemas/assignment";
import {
  workloadCellSchema,
  workloadInput,
  workloadSplitSchema,
  type Workload,
  type WorkloadInput,
} from "../schemas/workload";

/**
 * The cross-project work index and the workload built on it, through stored procedures only. The
 * procs drop every row the reader may not see; work on a project the reader cannot open reaches
 * the workload only as hours in the unnamed "other commitments" row.
 */

export async function listMyAssignments(
  input: ListMyAssignmentsInput,
  actorUserId: number,
): Promise<Assignment[]> {
  const { includeDone } = listMyAssignmentsInput.parse(input);
  const rows = await execProc("usp_Assignment_ListForMe", {
    ActorUserId: actorUserId,
    IncludeDone: includeDone,
  });
  return rows.map((row) => assignmentRowSchema.parse(row));
}

/** The reader's open work, read once a request however many parts of a page show it. */
export const listMyOpenWork = cache((actorUserId: number) => listMyAssignments({}, actorUserId));

export async function getWorkload(input: WorkloadInput, actorUserId: number): Promise<Workload> {
  const { from, to, projectId } = workloadInput.parse(input);
  const [cells = [], splits = []] = await execProcSets("usp_Resource_WorkloadHeatmap", {
    ActorUserId: actorUserId,
    From: from,
    To: to,
    ProjectId: projectId,
  });
  return {
    cells: cells.map((row) => workloadCellSchema.parse(row)),
    splits: splits.map((row) => workloadSplitSchema.parse(row)),
  };
}
