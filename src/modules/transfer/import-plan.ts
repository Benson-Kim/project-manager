import type { TransferModuleKey } from "./module-keys";
import { transferModuleInfo } from "./modules";
import { planImportFile } from "./service";
import type { TransferPlan } from "./registry";

/**
 * Reading a saved copy against one module and working out what it would do. Nothing is written
 * here: the plan's report is what a person is shown before they say to go ahead.
 */
export function planTransferImport(
  key: TransferModuleKey,
  input: { projectId: number; contents: string },
  actorUserId: number,
): Promise<TransferPlan> {
  return planImportFile(
    transferModuleInfo(key).module,
    { projectId: input.projectId, actorUserId },
    new TextEncoder().encode(input.contents),
  );
}
