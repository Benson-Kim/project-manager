import { uploadUrl } from "@/components/ui/attachments/upload-file";
import { extensionOf } from "@/lib/file-names";
import { messages } from "@/lib/messages";
import {
  acceptsExtension,
  NOTE_ACCEPT_POLICY,
  NOTE_MAX_UPLOAD_BYTES,
} from "@/modules/file-storage/schemas/attachment";

/**
 * Puts a picture on the note and gives back where it is served from (ADR-0084). Pictures are
 * ordinary note attachments, exactly as a picture pasted into the text already is, so the page's
 * layout carries an address and never the bytes.
 */

export type UploadedImage = { ok: true; src: string } | { ok: false; message: string };

/** A name for a picture that has only its bytes, with the ending its type goes by. */
export const pictureFileName = (type: string): string => {
  const ending = /^image\/([a-z0-9]+)/.exec(type)?.[1] ?? "png";
  return `picture.${ending === "jpeg" ? "jpg" : ending}`;
};

export async function uploadNoteImage(
  noteId: number,
  fileName: string,
  body: Blob,
): Promise<UploadedImage> {
  if (!acceptsExtension(NOTE_ACCEPT_POLICY, extensionOf(fileName))) {
    return { ok: false, message: messages.attachments.errors.imagesOnly };
  }
  if (body.size === 0) {
    return { ok: false, message: messages.attachments.errors.empty };
  }
  if (body.size > NOTE_MAX_UPLOAD_BYTES) {
    return { ok: false, message: messages.attachments.errors.tooLargeAt("10 MB") };
  }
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
