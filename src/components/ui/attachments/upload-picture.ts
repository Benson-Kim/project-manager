import { z } from "zod";
import {
  acceptsExtension,
  PICTURE_ACCEPT_POLICY,
  uploadLimitLabel,
  type AttachmentOwner,
} from "@/lib/attachment-limits";
import { typeRefusal } from "@/lib/attachment-refusal";
import { extensionOf } from "@/lib/file-names";
import { messages } from "@/lib/messages";
import { uploadUrl } from "./upload-file";

/** Puts a picture on a record that keeps its pictures out of the attachment list. */

/**
 * `permanent`: the picture itself is refused, so sending it again cannot succeed.
 * `retryAfterSeconds`: too many uploads just now; it can be sent again after that long.
 */
export type UploadedPicture =
  | { ok: true; fileAttachmentId: number }
  | { ok: false; message: string; permanent: boolean; retryAfterSeconds?: number };

const responseSchema = z.union([
  z.object({ ok: z.literal(true), data: z.object({ FileAttachmentId: z.number().int() }) }),
  z.object({
    ok: z.literal(false),
    error: z.object({ code: z.string().optional(), message: z.string().min(1) }),
  }),
]);

const refused = (message: string) => ({ ok: false, message, permanent: true }) as const;
const failed = (message: string) => ({ ok: false, message, permanent: false }) as const;
const DEFAULT_RETRY_SECONDS = 60;

/** Too large, the wrong type, or turned down by the file check. */
const refusesPicture = (status: number, code: string | undefined) =>
  status === 413 || status === 415 || (status === 422 && code === "VALIDATION");

/** A name for a picture that has only its bytes, with the ending its type goes by. */
export const pictureFileName = (type: string): string => {
  const ending = /^image\/([a-z0-9]+)/.exec(type)?.[1] ?? "png";
  return `picture.${ending === "jpeg" ? "jpg" : ending}`;
};

export async function uploadPicture(
  owner: AttachmentOwner,
  ownerId: number,
  fileName: string,
  body: Blob,
): Promise<UploadedPicture> {
  if (!acceptsExtension(PICTURE_ACCEPT_POLICY, extensionOf(fileName))) {
    const file = { name: fileName, type: body.type };
    return refused(typeRefusal(file, messages.attachments.errors.imagesOnly));
  }
  if (body.size === 0) return refused(messages.attachments.errors.empty);
  if (body.size > PICTURE_ACCEPT_POLICY.maxBytes) {
    const limit = uploadLimitLabel(PICTURE_ACCEPT_POLICY.maxBytes);
    return refused(messages.attachments.errors.tooLargeAt(limit));
  }
  try {
    const response = await fetch(`${uploadUrl(owner, ownerId, fileName)}&inline=1`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body,
    });
    const parsed = responseSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) return failed(messages.errors.INTERNAL);
    if (!parsed.data.ok) {
      const { code, message } = parsed.data.error;
      if (response.status === 429) {
        const wait = Number(response.headers.get("Retry-After")) || DEFAULT_RETRY_SECONDS;
        return { ...failed(message), retryAfterSeconds: wait };
      }
      return refusesPicture(response.status, code) ? refused(message) : failed(message);
    }
    if (!response.ok) return failed(messages.errors.INTERNAL);
    return { ok: true, fileAttachmentId: parsed.data.data.FileAttachmentId };
  } catch {
    return failed(messages.attachments.errors.pictureNotSent);
  }
}
