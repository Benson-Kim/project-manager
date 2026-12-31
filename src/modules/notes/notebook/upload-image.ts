import { downloadUrl } from "@/components/ui/attachments/upload-file";
import { uploadPicture } from "@/components/ui/attachments/upload-picture";

export { pictureFileName } from "@/components/ui/attachments/upload-picture";

/**
 * Puts a picture on the note and gives back where it is served from (ADR-0084). Pictures are
 * ordinary note attachments, exactly as a picture pasted into the text already is, so the page's
 * layout carries an address and never the bytes.
 */

export type UploadedImage = { ok: true; src: string } | { ok: false; message: string };

export async function uploadNoteImage(
  noteId: number,
  fileName: string,
  body: Blob,
): Promise<UploadedImage> {
  const sent = await uploadPicture("note", noteId, fileName, body);
  return sent.ok ? { ok: true, src: downloadUrl("note", sent.fileAttachmentId) } : sent;
}
