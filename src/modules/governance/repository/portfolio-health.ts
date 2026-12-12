import { execProc } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { viewerToday } from "@/lib/viewer-day";
import {
  portfolioProjectRowSchema,
  projectHealthSummarySchema,
  type PortfolioProjectRow,
  type ProjectHealthSummary,
} from "../schemas/portfolio";

/**
 * Project health, read through usp_Project_PortfolioSummary (every active project the actor can
 * reach) and usp_Project_HealthSummary (one project, Viewer and up). "Today" decides what is
 * overdue, so it is the viewer's own day unless the caller passes one.
 */

export async function getPortfolioSummary(
  actorUserId: number,
  today?: string,
): Promise<PortfolioProjectRow[]> {
  const rows = await execProc("usp_Project_PortfolioSummary", {
    ActorUserId: actorUserId,
    Today: today ?? (await viewerToday()),
  });
  return rows.map((row) => portfolioProjectRowSchema.parse(row));
}

export interface HealthSummaryOptions {
  today?: string;
  /** Leave Internal items out even for an internal actor: figures every report reader may see. */
  sharedOnly?: boolean;
}

export async function getProjectHealthSummary(
  projectId: number,
  actorUserId: number,
  options: HealthSummaryOptions = {},
): Promise<ProjectHealthSummary> {
  const rows = await execProc("usp_Project_HealthSummary", {
    ProjectId: projectId,
    ActorUserId: actorUserId,
    Today: options.today ?? (await viewerToday()),
    SharedOnly: options.sharedOnly ?? false,
  });
  if (rows.length === 0) throw new AppError("NOT_FOUND", "Project health not found");
  return projectHealthSummarySchema.parse(rows[0]);
}
