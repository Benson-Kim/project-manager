import { sanitizeFileName } from "@/lib/file-names";

export const TRANSFER_FILE_EXTENSION = ".modulus";

/**
 * The name a saved copy carries: the project, then what was saved. Everything a person typed
 * passes through the file-name cleaner first, so nothing user-written reaches a header.
 */
export function transferFileName(projectName: string, what: string): string {
  const stem = sanitizeFileName(`${projectName} ${what}`);
  return `${stem ?? what}${TRANSFER_FILE_EXTENSION}`;
}
