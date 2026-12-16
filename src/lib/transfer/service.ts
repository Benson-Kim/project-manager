import { parseEnvelope, sealEnvelope, serializeEnvelope, ENVELOPE_VERSION } from "./envelope";
import { transferFileName } from "./file-name";
import type { ImportContext, RegisteredTransfer, TransferContext, TransferPlan } from "./registry";

export const TRANSFER_APP_VERSION = process.env.npm_package_version ?? "0.0.0";

export interface TransferExport {
  fileName: string;
  contents: string;
}

export interface ExportSource {
  projectName: string;
  appName: string;
  appVersion: string;
}

/** The file text for one module of one project. Access is the read proc's own check. */
export async function buildExportFile(
  module: RegisteredTransfer,
  ctx: TransferContext,
  source: ExportSource,
  now: Date = new Date(),
): Promise<string> {
  const payload = await module.buildPayload(ctx);
  return serializeEnvelope(
    sealEnvelope({
      modulus: ENVELOPE_VERSION,
      module: module.key,
      schemaVersion: module.schemaVersion,
      app: { name: source.appName, version: source.appVersion },
      exportedAtUtc: now.toISOString(),
      source: { projectName: source.projectName },
      payload,
    }),
  );
}

export async function buildModuleTransferExport(
  module: RegisteredTransfer,
  projectName: string,
  fileWord: string,
  ctx: TransferContext,
  appName: string,
  appVersion: string = TRANSFER_APP_VERSION,
  now: Date = new Date(),
): Promise<TransferExport> {
  const contents = await buildExportFile(module, ctx, { projectName, appName, appVersion }, now);
  return { fileName: transferFileName(projectName, fileWord), contents };
}

/** Reads a file against one module and plans the import; nothing is written until apply runs. */
export function planImportFile(
  module: RegisteredTransfer,
  ctx: ImportContext,
  bytes: Uint8Array,
): Promise<TransferPlan> {
  return module.planImport(ctx, parseEnvelope(bytes, module.key));
}

export function planModuleTransferImport(
  module: RegisteredTransfer,
  input: { projectId: number; contents: string },
  actorUserId: number,
): Promise<TransferPlan> {
  return planImportFile(
    module,
    { projectId: input.projectId, actorUserId },
    new TextEncoder().encode(input.contents),
  );
}
