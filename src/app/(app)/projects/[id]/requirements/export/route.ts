import { toCsv } from "@/lib/csv";
import { exportRoute } from "@/lib/export-route";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { registerType } from "@/modules/requirements/components/register-model";
import { requirementCsvRows } from "@/modules/requirements/export";
import { listRequirementsForExport } from "@/modules/requirements/repository/requirements";
import { parseProjectId } from "../../project-id";

/**
 * GET /projects/<id>/requirements/export: the register as CSV. ?type= narrows it to one requirement
 * type, checked against the catalog rather than passed through.
 */
export const dynamic = "force-dynamic";

export const GET = exportRoute<{ id: string }>(
  "requirements-csv",
  async ({ request, params, userId }) => {
    const projectId = parseProjectId(params.id);
    if (projectId === null) return null;
    const allows = await getProjectPermissions(projectId, userId);
    if (!allows("requirements:read")) return null;

    const type = registerType(new URL(request.url).searchParams.get("type") ?? undefined);
    const rows = await listRequirementsForExport(userId, projectId, type);
    const totalCount = rows[0]?.TotalCount ?? rows.length;
    return {
      body: toCsv(requirementCsvRows(rows)),
      contentType: "text/csv; charset=utf-8",
      fileName: `requirements-${projectId}.csv`,
      headers:
        totalCount > rows.length
          ? { "X-Export-Truncated": "true", "X-Export-Total-Count": String(totalCount) }
          : undefined,
    };
  },
);
