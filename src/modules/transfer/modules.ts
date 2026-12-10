import type { Permission } from "@/lib/auth/types";
import { messages } from "@/lib/messages";
import { governanceTransfer } from "@/modules/governance/transfer";
import { wbsTransfer } from "@/modules/key-deliverables/transfer";
import { requirementsTransfer } from "@/modules/requirements/transfer";
import type { TransferModuleKey } from "./module-keys";
import { TransferRegistry, type RegisteredTransfer } from "./registry";

/**
 * The one place that says which modules travel, what each asks of the person taking or bringing a
 * file, and the word its file is named after. Server code only: the registry pulls in the stored
 * procedure calls behind every module.
 */
export interface TransferModuleInfo {
  module: RegisteredTransfer;
  /** What taking a copy asks for — the module's own read level. */
  readPermission: Permission;
  /** What writing the file's rows asks for — the same level the module's own writes ask for. */
  writePermission: Permission;
  /** The word the saved file is named after, after the project's name. */
  fileWord: string;
}

const INFO: Record<TransferModuleKey, TransferModuleInfo> = {
  requirements: {
    module: requirementsTransfer,
    readPermission: "requirements:read",
    writePermission: "requirements:create",
    fileWord: messages.transfer.requirementsFile,
  },
  "key-deliverables": {
    module: wbsTransfer,
    readPermission: "key-deliverables:read",
    writePermission: "key-deliverables:create",
    fileWord: messages.transfer.deliverablesFile,
  },
  governance: {
    module: governanceTransfer,
    readPermission: "governance:read",
    writePermission: "governance:create",
    fileWord: messages.transfer.governanceFile,
  },
};

export const transferRegistry = new TransferRegistry([
  requirementsTransfer,
  wbsTransfer,
  governanceTransfer,
]);

export function transferModuleInfo(key: TransferModuleKey): TransferModuleInfo {
  return INFO[key];
}

/**
 * The version recorded in a saved file. The server holds no version constant; the file carries it
 * so a person can say which copy of the program wrote it, and nothing reads it back.
 */
export const TRANSFER_APP_VERSION = process.env.npm_package_version ?? "0.0.0";
