import { getFinancialSheet } from "@/modules/financials/repository/financials";
import type { SheetDto } from "@/modules/financials/schemas/financial";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { parseProjectId } from "../../project-id";

/**
 * The financial a download route names, or null when the reader may not read the project's
 * financials or the financial belongs to another project than the path's.
 */
export async function readProjectFinancial(
  params: { id: string; financialId: string },
  userId: number,
): Promise<SheetDto | null> {
  const projectId = parseProjectId(params.id);
  const financialId = parseProjectId(params.financialId);
  if (projectId === null || financialId === null) return null;
  const allows = await getProjectPermissions(projectId, userId);
  if (!allows("financials:read")) return null;
  const sheet = await getFinancialSheet(financialId, userId);
  return sheet.financial.projectId === projectId ? sheet : null;
}
