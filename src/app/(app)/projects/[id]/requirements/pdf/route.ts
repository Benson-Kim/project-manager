import { exportRoute } from "@/lib/export-route";
import { messages } from "@/lib/messages";
import { viewerToday } from "@/lib/viewer-day";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { getProjectById } from "@/modules/projects/repository/projects";
import { registerType } from "@/modules/requirements/components/register-model";
import { requirementPdf } from "@/modules/requirements/export";
import { listRequirementsForExport } from "@/modules/requirements/repository/requirements";
import { parseProjectId } from "../../project-id";

/**
 * GET /projects/<id>/requirements/pdf: the register as a PDF, with the project's name in its title.
 * ?type= narrows it to one requirement type, checked against the catalog.
 */
export const dynamic = "force-dynamic";

export const GET = exportRoute<{ id: string }>(
  "requirements-pdf",
  async ({ request, params, userId }) => {
    const projectId = parseProjectId(params.id);
    if (projectId === null) return null;
    const allows = await getProjectPermissions(projectId, userId);
    if (!allows("requirements:read")) return null;

    const type = registerType(new URL(request.url).searchParams.get("type") ?? undefined);
    const [project, rows] = await Promise.all([
      getProjectById(projectId, userId),
      listRequirementsForExport(userId, projectId, type),
    ]);
    const title = project.ProjectName ?? messages.app.untitled;
    const totalCount = rows[0]?.TotalCount ?? rows.length;
    return {
      body: requirementPdf(rows, title, await viewerToday()) as BodyInit,
      contentType: "application/pdf",
      fileName: `requirements-${projectId}.pdf`,
      headers:
        totalCount > rows.length
          ? { "X-Export-Truncated": "true", "X-Export-Total-Count": String(totalCount) }
          : undefined,
    };
  },
);
