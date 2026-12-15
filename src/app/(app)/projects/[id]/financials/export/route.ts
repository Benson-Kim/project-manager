import { toCsv } from "@/lib/csv";
import { exportRoute } from "@/lib/export-route";
import { listParamsSchema } from "@/lib/list-params";
import { projectCsvRows } from "@/modules/financials/calc/export";
import { getFinancialSheet, listFinancials } from "@/modules/financials/repository/financials";
import type { SheetDto } from "@/modules/financials/schemas/financial";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { parseProjectId } from "../../project-id";

/**
 * GET /projects/<id>/financials/export: every financial of the project as one CSV, a row each with
 * a column per document (ADR-0030). At most 50 financials per project (ADR-0029), read four at a
 * time.
 */
export const dynamic = "force-dynamic";

export const GET = exportRoute<{ id: string }>("financials-csv", async ({ params, userId }) => {
  const projectId = parseProjectId(params.id);
  if (projectId === null) return null;
  const allows = await getProjectPermissions(projectId, userId);
  if (!allows("financials:read")) return null;

  const rows = await listFinancials(listParamsSchema.parse({}), userId, projectId, 100);
  const sheets: SheetDto[] = [];
  for (let i = 0; i < rows.length; i += 4) {
    const batch = await Promise.all(
      rows.slice(i, i + 4).map((r) => getFinancialSheet(r.FinancialId, userId)),
    );
    sheets.push(...batch.filter((s) => s.financial.projectId === projectId));
  }
  return {
    body: toCsv(projectCsvRows(sheets)),
    contentType: "text/csv; charset=utf-8",
    fileName: `project-${projectId}-financials.csv`,
  };
});
