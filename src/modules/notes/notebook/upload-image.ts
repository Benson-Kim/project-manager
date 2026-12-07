import { uploadUrl } from "@/components/ui/attachments/upload-file";
import { messages } from "@/lib/messages";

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
  try {
    const response = await fetch(`${uploadUrl("note", noteId, fileName)}&inline=1`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body,
    });
    const parsed = (await response.json().catch(() => null)) as
      | { ok: true; data: { FileAttachmentId: number } }
      | { ok: false; error: { message: string } }
      | null;
    if (!parsed) return { ok: false, message: messages.errors.INTERNAL };
    if (!parsed.ok) return { ok: false, message: parsed.error.message };
    if (!response.ok) return { ok: false, message: messages.errors.INTERNAL };
    return { ok: true, src: `/api/files/${parsed.data.FileAttachmentId}?owner=note` };
  } catch {
    return { ok: false, message: messages.errors.INTERNAL };
  }
}
