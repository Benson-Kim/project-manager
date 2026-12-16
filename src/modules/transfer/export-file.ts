import { messages } from "@/lib/messages";
import { buildModuleTransferExport, type TransferExport } from "@/lib/transfer/service";
import { getProjectById } from "@/modules/projects/repository/projects";
import type { TransferModuleKey } from "./module-keys";
import { transferModuleInfo, TRANSFER_APP_VERSION } from "./modules";

export type { TransferExport };

/**
 * One module's records as the text of a saved copy, named after the project it came from. The
 * read procedures behind the module decide whether this person may see any of it.
 */
export async function buildTransferExport(
  key: TransferModuleKey,
  ctx: { projectId: number; actorUserId: number },
): Promise<TransferExport> {
  const info = transferModuleInfo(key);
  const project = await getProjectById(ctx.projectId, ctx.actorUserId);
  return buildModuleTransferExport(
    info.module,
    project.ProjectName,
    info.fileWord,
    ctx,
    messages.app.name,
    TRANSFER_APP_VERSION,
  );
}
