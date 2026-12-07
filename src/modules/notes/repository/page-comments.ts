import { execProc } from "@/lib/db";
import {
  commentReplyRowSchema,
  commentReplySchema,
  pageCommentRowSchema,
  pageCommentSchema,
  type CommentReplyRow,
  type CreatePageCommentValues,
  type PageComment,
  type ReplyToPageCommentValues,
} from "../schemas/page-comment";

/**
 * Review comments repository — stored procedures only, zod row parsing (STANDARDS §2.5).
 * One read brings every live comment on every page of a note, with its replies, which is what
 * the reviews drawer shows (ADR-0084).
 */

/** FOR JSON writes DATETIME2 without a zone; the columns are UTC. */
const utc = (v: unknown) => (typeof v === "string" && !/(Z|[+-]\d\d:\d\d)$/.test(v) ? `${v}Z` : v);

export async function listPageComments(
  noteId: number,
  actorUserId: number,
): Promise<PageComment[]> {
  const rows = await execProc<unknown>("usp_NotePageComment_List", {
    NoteId: noteId,
    ActorUserId: actorUserId,
  });
  return rows.map((raw) => {
    const row = pageCommentRowSchema.parse(raw);
    const replies = row.RepliesJson
      ? (JSON.parse(row.RepliesJson) as Record<string, unknown>[]).map((r) =>
          commentReplySchema.parse({ ...r, CreatedAtUtc: utc(r.CreatedAtUtc) }),
        )
      : [];
    return { ...pageCommentSchema.parse(row), replies };
  });
}

export async function createPageComment(
  input: CreatePageCommentValues,
  actorUserId: number,
): Promise<PageComment> {
  const rows = await execProc<unknown>("usp_NotePageComment_Create", {
    NoteTabId: input.noteTabId,
    Body: input.body,
    QuoteText: input.quoteText,
    StatusKey: input.status,
    ActorUserId: actorUserId,
  });
  return { ...pageCommentSchema.parse(pageCommentRowSchema.parse(rows[0])), replies: [] };
}

export async function setPageCommentStatus(
  commentId: number,
  status: string,
  rowVer: number,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_NotePageComment_SetStatus", {
    NotePageCommentId: commentId,
    StatusKey: status,
    RowVer: rowVer,
    ActorUserId: actorUserId,
  });
}

export async function deletePageComment(
  commentId: number,
  rowVer: number,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_NotePageComment_Delete", {
    NotePageCommentId: commentId,
    RowVer: rowVer,
    ActorUserId: actorUserId,
  });
}

export async function replyToPageComment(
  input: ReplyToPageCommentValues,
  actorUserId: number,
): Promise<CommentReplyRow> {
  const rows = await execProc<unknown>("usp_NotePageCommentReply_Create", {
    NotePageCommentId: input.commentId,
    Body: input.body,
    ActorUserId: actorUserId,
  });
  return commentReplyRowSchema.parse(rows[0]);
}
