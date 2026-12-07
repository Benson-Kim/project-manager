import { z } from "zod";
import { messages } from "@/lib/messages";
import { rowVerSchema } from "@/modules/projects/schemas/project";

/**
 * Review comments on a page (ADR-0084). A comment may quote the words it was raised on; the
 * quote is a copy, not an anchor into the HTML, so editing the page never moves or breaks it.
 */

export const COMMENT_BODY_MAX = 2_000;
export const COMMENT_QUOTE_MAX = 400;

export const COMMENT_STATUSES = ["open", "needs-revision", "approved", "resolved"] as const;
export type CommentStatus = (typeof COMMENT_STATUSES)[number];

const id = z.coerce.number().int().positive();

const body = z
  .string()
  .trim()
  .min(1, messages.errors.VALIDATION)
  .max(COMMENT_BODY_MAX, messages.errors.VALIDATION);

export const commentReplySchema = z.object({
  NotePageCommentReplyId: z.number().int(),
  Body: z.string(),
  CreatedAtUtc: z.coerce.date(),
  CreatedByName: z.string().nullable(),
});

export type CommentReply = z.infer<typeof commentReplySchema>;

export const commentReplyRowSchema = commentReplySchema.extend({
  NotePageCommentId: z.number().int(),
  RowVer: rowVerSchema,
});

export type CommentReplyRow = z.infer<typeof commentReplyRowSchema>;

export const pageCommentRowSchema = z.object({
  NotePageCommentId: z.number().int(),
  NoteTabId: z.number().int(),
  Body: z.string(),
  QuoteText: z.string().nullable(),
  StatusKey: z.enum(COMMENT_STATUSES),
  CreatedAtUtc: z.coerce.date(),
  CreatedByName: z.string().nullable(),
  RowVer: rowVerSchema,
  RepliesJson: z.string().nullable(),
});

export type PageCommentRow = z.infer<typeof pageCommentRowSchema>;

/** The comment itself, without the replies the proc carries alongside it. */
export const pageCommentSchema = pageCommentRowSchema.omit({ RepliesJson: true });

export interface PageComment extends Omit<PageCommentRow, "RepliesJson"> {
  replies: CommentReply[];
}

export const createPageCommentSchema = z.object({
  noteTabId: id,
  body,
  quoteText: z
    .string()
    .trim()
    .max(COMMENT_QUOTE_MAX)
    .nullish()
    .transform((v) => v || null),
  status: z
    .enum(COMMENT_STATUSES)
    .nullish()
    .transform((v) => v ?? "open"),
});

export const setPageCommentStatusSchema = z.object({
  commentId: id,
  status: z.enum(COMMENT_STATUSES),
  rowVer: rowVerSchema,
});

export const deletePageCommentSchema = z.object({ commentId: id, rowVer: rowVerSchema });
export const replyToPageCommentSchema = z.object({ commentId: id, body });

export type CreatePageCommentValues = z.output<typeof createPageCommentSchema>;
export type ReplyToPageCommentValues = z.output<typeof replyToPageCommentSchema>;
