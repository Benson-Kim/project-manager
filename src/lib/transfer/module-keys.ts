/**
 * The modules whose records can be saved to a file and brought back in, named once so the page
 * controls, the download route and the registry cannot drift apart. This file holds no server
 * code, so a browser component may read it.
 */
export const TRANSFER_MODULE_KEYS = ["requirements", "key-deliverables", "governance"] as const;

export type TransferModuleKey = (typeof TRANSFER_MODULE_KEYS)[number];

export function isTransferModuleKey(value: string): value is TransferModuleKey {
  return (TRANSFER_MODULE_KEYS as readonly string[]).includes(value);
}

/** Where a saved file of one module comes from, and where a brought-in one is written. */
export function transferDownloadHref(projectId: number, module: TransferModuleKey): string {
  return `/api/projects/${projectId}/transfer/${module}`;
}
