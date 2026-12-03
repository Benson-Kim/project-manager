import { parseEnvelope, sealEnvelope, serializeEnvelope, ENVELOPE_VERSION } from "./envelope";
import type { ImportContext, RegisteredTransfer, TransferContext, TransferPlan } from "./registry";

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

/** Reads a file against one module and plans the import; nothing is written until apply runs. */
export function planImportFile(
  module: RegisteredTransfer,
  ctx: ImportContext,
  bytes: Uint8Array,
): Promise<TransferPlan> {
  return module.planImport(ctx, parseEnvelope(bytes, module.key));
}
