import { messages } from "@/lib/messages";
import { getProjectById } from "@/modules/projects/repository/projects";
import { transferFileName } from "./file-name";
import type { TransferModuleKey } from "./module-keys";
import { transferModuleInfo, TRANSFER_APP_VERSION } from "./modules";
import { buildExportFile } from "./service";

export interface TransferExport {
  fileName: string;
  contents: string;
}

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
  const contents = await buildExportFile(info.module, ctx, {
    projectName: project.ProjectName,
    appName: messages.app.name,
    appVersion: TRANSFER_APP_VERSION,
  });
  return { fileName: transferFileName(project.ProjectName, info.fileWord), contents };
}
