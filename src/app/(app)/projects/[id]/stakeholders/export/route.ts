import { toCsv } from "@/lib/csv";
import { exportRoute } from "@/lib/export-route";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { stakeholderCsvRows } from "@/modules/stakeholders/export";
import { listStakeholdersForExport } from "@/modules/stakeholders/repository/stakeholders";
import { parseProjectId } from "../../project-id";

/**
 * GET /projects/<id>/stakeholders/export: the stakeholder register with its communication plan as
 * CSV.
 */
export const dynamic = "force-dynamic";

export const GET = exportRoute<{ id: string }>("stakeholders-csv", async ({ params, userId }) => {
  const projectId = parseProjectId(params.id);
  if (projectId === null) return null;
  const allows = await getProjectPermissions(projectId, userId);
  if (!allows("stakeholders:read")) return null;

  const rows = await listStakeholdersForExport(userId, projectId);
  const totalCount = rows[0]?.TotalCount ?? rows.length;
  return {
    body: toCsv(stakeholderCsvRows(rows)),
    contentType: "text/csv; charset=utf-8",
    fileName: `stakeholders-${projectId}.csv`,
    headers:
      totalCount > rows.length
        ? { "X-Export-Truncated": "true", "X-Export-Total-Count": String(totalCount) }
        : undefined,
  };
});
