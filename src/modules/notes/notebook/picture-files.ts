/**
 * The files behind a marked-up picture (ADR-0087): which note attachment an address points at, and
 * whether a page still uses it, so a copy no page needs can be tidied away.
 */

/** The note attachment a picture address points at, or null for anything else. */
export function noteFileIdOf(src: string | null | undefined): number | null {
  const match = /^\/api\/files\/(\d+)\?owner=note(?:&|$)/.exec(src ?? "");
  return match ? Number(match[1]) : null;
}

/** Whether any of these page texts (layout JSON, page HTML) still points at the attachment. */
export function mentionsFile(
  texts: readonly (string | null | undefined)[],
  fileAttachmentId: number,
): boolean {
  const pattern = new RegExp(`/api/files/${fileAttachmentId}(?![0-9])`);
  return texts.some((text) => Boolean(text && pattern.test(text)));
}
