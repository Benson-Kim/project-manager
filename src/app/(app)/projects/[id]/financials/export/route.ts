import { toCsv } from "@/lib/csv";
import { exportRoute } from "@/lib/export-route";
import { projectCsvRows } from "@/modules/financials/calc/export";
import { exportProjectSheets } from "@/modules/financials/repository/financials";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { parseProjectId } from "../../project-id";

/**
 * GET /projects/<id>/financials/export: every financial of the project as one CSV, a row each with
 * a column per document (ADR-0030) in a single round-trip.
 */
export const dynamic = "force-dynamic";

export const GET = exportRoute<{ id: string }>("financials-csv", async ({ params, userId }) => {
  const projectId = parseProjectId(params.id);
  if (projectId === null) return null;
  const allows = await getProjectPermissions(projectId, userId);
  if (!allows("financials:read")) return null;

  const sheets = await exportProjectSheets(projectId, userId);
  const projectSheets = sheets.filter((s) => s.financial.projectId === projectId);
  return {
    body: toCsv(projectCsvRows(projectSheets)),
    contentType: "text/csv; charset=utf-8",
    fileName: `project-${projectId}-financials.csv`,
  };
});
