import { z } from "zod";
import {
  ACCEPTED_EXTENSIONS,
  ACCEPTED_MIME_TYPES,
  type AttachmentAcceptPolicy,
  ATTACHMENT_OWNERS,
  type AttachmentOwner,
  attachmentOwnerSchema,
  acceptsExtension,
  acceptsMimeType,
  DEFAULT_ACCEPT_POLICY,
  IMAGE_EXTENSIONS,
  IMAGE_MIME_TYPES,
  isImageOnly,
  MAX_UPLOAD_BYTES,
  NOTE_ACCEPT_POLICY,
  NOTE_MAX_UPLOAD_BYTES,
  PICTURE_ACCEPT_POLICY,
  resolveAcceptPolicy,
  STORAGE_LOCATION_MAX,
  uploadLimitLabel,
} from "@/lib/attachment-limits";
import { FILE_NAME_MAX, sanitizeFileName } from "@/lib/file-names";
import { messages } from "@/lib/messages";
import { rowVerSchema } from "@/lib/schemas/row-ver";

export {
  ACCEPTED_EXTENSIONS,
  ACCEPTED_MIME_TYPES,
  type AttachmentAcceptPolicy,
  ATTACHMENT_OWNERS,
  type AttachmentOwner,
  attachmentOwnerSchema,
  acceptsExtension,
  acceptsMimeType,
  DEFAULT_ACCEPT_POLICY,
  IMAGE_EXTENSIONS,
  IMAGE_MIME_TYPES,
  isImageOnly,
  MAX_UPLOAD_BYTES,
  NOTE_ACCEPT_POLICY,
  NOTE_MAX_UPLOAD_BYTES,
  PICTURE_ACCEPT_POLICY,
  resolveAcceptPolicy,
  STORAGE_LOCATION_MAX,
  uploadLimitLabel,
};

/** The row shape of usp_<Owner>_{ListFiles,AddFile,RenameFile}. */
export const attachmentRowSchema = z.object({
  FileAttachmentId: z.number().int(),
  FileName: z.string(),
  /** The sniffed type; null for a location. */
  ContentType: z.string().nullable(),
  /** Null for a location (it has no bytes). BIGINT arrives as a string. */
  SizeBytes: z.coerce.number().int().nullable(),
  /** Where the file is kept (a URL, a network path…) when it was not uploaded. */
  StorageLocation: z.string().nullable(),
  CreatedAtUtc: z.date(),
  CreatedByName: z.string().nullable(),
  RowVer: rowVerSchema,
});

export type AttachmentRow = z.infer<typeof attachmentRowSchema>;

/** A display name, cleaned the same way on both sides (src/lib/file-names.ts). */
export const fileNameSchema = z
  .string()
  .transform((v, ctx) => {
    const clean = sanitizeFileName(v);
    if (clean === null) {
      ctx.addIssue({ code: "custom", message: messages.attachments.errors.nameRequired });
      return z.NEVER;
    }
    return clean;
  })
  .pipe(z.string().max(FILE_NAME_MAX));

export const storageLocationSchema = z
  .string()
  .trim()
  .min(1, messages.attachments.errors.locationRequired)
  .max(STORAGE_LOCATION_MAX)
  .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), messages.attachments.errors.locationRequired);

const fileAttachmentId = z.coerce.number().int().positive();
const ownerId = z.coerce.number().int().positive();

export const renameAttachmentInput = z.object({
  owner: attachmentOwnerSchema,
  fileAttachmentId,
  rowVer: rowVerSchema,
  fileName: fileNameSchema,
});

export const removeAttachmentInput = z.object({
  owner: attachmentOwnerSchema,
  fileAttachmentId,
  rowVer: rowVerSchema,
});

/** One record's attachments, read from a client sheet. */
export const listAttachmentsInput = z
  .object({
    owner: attachmentOwnerSchema,
    ownerId,
  })
  .strict();

export const addLocationInput = z.object({
  owner: attachmentOwnerSchema,
  ownerId,
  fileName: fileNameSchema,
  storageLocation: storageLocationSchema,
});

/** The upload's query string: POST /api/files?owner=…&ownerId=…&name=… */
export const uploadQuerySchema = z.object({
  owner: attachmentOwnerSchema,
  ownerId,
  name: fileNameSchema,
  inline: z
    .literal("1")
    .optional()
    .transform((value) => value === "1"),
});

/** The download's: GET /api/files/<id>?owner=… */
export const downloadParamsSchema = z.object({
  owner: attachmentOwnerSchema,
  id: fileAttachmentId,
  inline: z
    .literal("1")
    .optional()
    .transform((value) => value === "1"),
});

/** A location opens as a link only when it is a web address; anything else is shown as text. */
export function locationHref(location: string): string | null {
  try {
    const url = new URL(location);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}
