"use client";

import { useState } from "react";
import { VisibilitySelect } from "@/components/ui/form/visibility-select";
import { formatDate } from "@/lib/format";
import { actions as actionsMessages } from "@/lib/messages/common";
import { notes as notesMessages } from "@/lib/messages/notes";
import { visibility as visibilityMessages } from "@/lib/messages/projects";
import type { VisibilityScope } from "@/lib/visibility";
import {
  createPageCommentAction,
  deletePageCommentAction,
  replyToPageCommentAction,
  setPageCommentStatusAction,
} from "../../actions";
import type { NoteRow, NoteStatus, NoteTabRow } from "../../schemas/note";
import { NOTE_STATUSES } from "../../schemas/note";
import type { NotebookWithNotes } from "../../schemas/notebook";
import { COMMENT_STATUSES, type CommentStatus, type PageComment } from "../../schemas/page-comment";
import { readingMinutes } from "../../notebook/page-model";
import {
  type CommentFilter,
  commentsUnder,
  emptyComments,
  filterShowingPosted,
} from "../../notebook/review-filter";

type RunAction = (
  call: () => Promise<{ ok: boolean } & Record<string, unknown>>,
  onOk?: () => void,
) => void;

const M = notesMessages;

const COMMENT_LABELS: Record<CommentStatus, string> = {
  open: M.statusOpen,
  approved: M.statusApproved,
  "needs-revision": M.statusNeedsRevision,
  resolved: M.statusResolved,
};

const NOTE_STATUS_LABELS: Record<NoteStatus, string> = {
  draft: M.statusDraft,
  "in-review": M.statusInReview,
  approved: M.statusApproved,
  archived: actionsMessages.close,
};

export interface NoteMetadataFields {
  ownerName: string;
  status: NoteStatus | "";
  targetDate: string;
  tags: string[];
  visibilityScope: VisibilityScope;
}

/**
 * The right-hand drawer (ADR-0084): the review comments raised on this note's pages, filtered by
 * where they stand and answerable in place, and the document panel — who owns the note, where it
 * stands, when it is wanted, its tags, how long it is and what has changed.
 */
export function ReviewsDrawer({
  notebooks,
  tab,
  note,
  notebook,
  page,
  comments,
  quote,
  words,
  canUpdate,
  canDelete,
  isExternal = false,
  onDeleteNote,
  onMoveToNotebook,
  metadata,
  onMetadata,
  onQuote,
  onTab,
  onClose,
  onRun,
}: {
  tab: "reviews" | "metadata";
  note: NoteRow;
  notebook: NotebookWithNotes | null;
  page: NoteTabRow | undefined;
  comments: PageComment[];
  quote: string;
  words: number;
  canUpdate: boolean;
  canDelete: boolean;
  isExternal?: boolean;
  notebooks: NotebookWithNotes[];
  onDeleteNote: () => void;
  onMoveToNotebook: (notebookId: number | null) => void;
  metadata: NoteMetadataFields;
  onMetadata: (fields: NoteMetadataFields, save: boolean) => void;
  onQuote: (quote: string) => void;
  onTab: (tab: "reviews" | "metadata") => void;
  onClose: () => void;
  onRun: RunAction;
}) {
  return (
    <aside
      onClick={(e) => e.stopPropagation()}
      className="nb-no-print nb-pop z-20 flex h-full w-80 shrink-0 flex-col border-l border-slate-200/70 bg-white dark:border-slate-800/70 dark:bg-[#0F1420]"
    >
      <div className="flex items-center justify-between border-b border-slate-200/70 px-4 pt-3.5 dark:border-slate-800/70">
        <div className="flex items-center gap-4">
          <button
            type="button"
            aria-pressed={tab === "reviews"}
            onClick={() => onTab("reviews")}
            className={`min-h-mini border-b-2 pb-2.5 text-xs ${
              tab === "reviews"
                ? "border-brand-600 font-semibold text-slate-900 dark:text-white"
                : "border-transparent font-medium text-slate-400"
            }`}
          >
            {M.reviews}
          </button>
          <button
            type="button"
            aria-pressed={tab === "metadata"}
            onClick={() => onTab("metadata")}
            className={`min-h-mini border-b-2 pb-2.5 text-xs ${
              tab === "metadata"
                ? "border-brand-600 font-semibold text-slate-900 dark:text-white"
                : "border-transparent font-medium text-slate-400"
            }`}
          >
            {M.metadata}
          </button>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={M.closePanel}
          title={M.closePanel}
          className="-mt-2 inline-flex size-mini items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
        >
          ×
        </button>
      </div>

      {tab === "reviews" ? (
        <Reviews
          comments={comments}
          page={page}
          quote={quote}
          canUpdate={canUpdate}
          canDelete={canDelete}
          onQuote={onQuote}
          onRun={onRun}
        />
      ) : (
        <Metadata
          note={note}
          notebook={notebook}
          notebooks={notebooks}
          words={words}
          canUpdate={canUpdate}
          canDelete={canDelete}
          isExternal={isExternal}
          metadata={metadata}
          onMetadata={onMetadata}
          onDeleteNote={onDeleteNote}
          onMoveToNotebook={onMoveToNotebook}
        />
      )}
    </aside>
  );
}

function Reviews({
  comments,
  page,
  quote,
  canUpdate,
  canDelete,
  onQuote,
  onRun,
}: {
  comments: PageComment[];
  page: NoteTabRow | undefined;
  quote: string;
  canUpdate: boolean;
  canDelete: boolean;
  onQuote: (quote: string) => void;
  onRun: RunAction;
}) {
  const [filter, setFilter] = useState<CommentFilter>("all");
  const [body, setBody] = useState("");
  const [status, setStatus] = useState<CommentStatus>("open");
  const [replyTo, setReplyTo] = useState<number | null>(null);
  const [replyBody, setReplyBody] = useState("");

  const shown = commentsUnder(comments, filter);
  const empty = emptyComments(filter, comments.length);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="nb-quiet-scroll flex items-center gap-1 overflow-x-auto border-b border-slate-100 px-4 py-2.5 text-[11px] dark:border-slate-800/80">
        {(["all", ...COMMENT_STATUSES] as const).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
            className={`min-h-6 rounded-md px-2 py-0.5 whitespace-nowrap ${
              filter === key
                ? "bg-slate-900 text-white dark:bg-brand-600"
                : "text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            }`}
          >
            {key === "all" ? M.allComments : COMMENT_LABELS[key]}
          </button>
        ))}
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {shown.length === 0 ? (
          <div
            className="py-10 text-center text-xs text-slate-400"
            data-testid="note-comments-empty"
          >
            {empty.kind === "filtered" && filter !== "all"
              ? M.noCommentsMarked(COMMENT_LABELS[filter], empty.hidden)
              : M.noComments}
          </div>
        ) : (
          shown.map((comment) => (
            <article
              key={comment.NotePageCommentId}
              className="space-y-2 rounded-xl border border-slate-200/80 p-3 text-xs dark:border-slate-800"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                  {comment.CreatedByName ?? ""}
                </span>
                <span className="shrink-0 text-[10px] text-slate-400">
                  {formatDate(comment.CreatedAtUtc)}
                </span>
              </div>
              {comment.QuoteText ? (
                <div className="border-l-2 border-brand-500 bg-brand-50/70 px-2.5 py-1.5 text-[11px] italic dark:bg-brand-600/15">
                  {comment.QuoteText}
                </div>
              ) : null}
              <p className="text-slate-600 dark:text-slate-300">{comment.Body}</p>

              {comment.replies.map((reply) => (
                <div
                  key={reply.NotePageCommentReplyId}
                  className="ml-3 border-l border-slate-200 pl-2.5 text-[11px] dark:border-slate-700"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-600 dark:text-slate-300">
                      {reply.CreatedByName ?? ""}
                    </span>
                    <span className="text-slate-400">{formatDate(reply.CreatedAtUtc)}</span>
                  </div>
                  <p className="text-slate-500 dark:text-slate-400">{reply.Body}</p>
                </div>
              ))}

              <div className="flex items-center justify-between gap-2 pt-1">
                {canUpdate ? (
                  <select
                    value={comment.StatusKey}
                    onChange={(e) =>
                      onRun(() =>
                        setPageCommentStatusAction({
                          commentId: comment.NotePageCommentId,
                          status: e.target.value as CommentStatus,
                          rowVer: comment.RowVer,
                        }),
                      )
                    }
                    aria-label={M.status}
                    className="rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 focus:outline-none dark:bg-slate-800 dark:text-slate-300"
                  >
                    {COMMENT_STATUSES.map((key) => (
                      <option key={key} value={key}>
                        {COMMENT_LABELS[key]}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-[11px] text-slate-500">
                    {COMMENT_LABELS[comment.StatusKey]}
                  </span>
                )}
                <div className="flex items-center gap-2">
                  {canUpdate ? (
                    <button
                      type="button"
                      onClick={() =>
                        setReplyTo(
                          replyTo === comment.NotePageCommentId ? null : comment.NotePageCommentId,
                        )
                      }
                      className="inline-flex min-h-6 items-center px-1.5 text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-400"
                    >
                      {M.reply}
                    </button>
                  ) : null}
                  {canDelete ? (
                    <button
                      type="button"
                      onClick={() =>
                        onRun(() =>
                          deletePageCommentAction({
                            commentId: comment.NotePageCommentId,
                            rowVer: comment.RowVer,
                          }),
                        )
                      }
                      aria-label={M.deleteComment}
                      title={M.deleteComment}
                      className="inline-flex size-6 items-center justify-center rounded text-[11px] text-slate-400 hover:text-rose-500"
                    >
                      ×
                    </button>
                  ) : null}
                </div>
              </div>

              {replyTo === comment.NotePageCommentId ? (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                    placeholder={M.replyPlaceholder}
                    aria-label={M.reply}
                    className="flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] focus:border-brand-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!replyBody.trim()) return;
                      onRun(
                        () =>
                          replyToPageCommentAction({
                            commentId: comment.NotePageCommentId,
                            body: replyBody,
                          }),
                        () => {
                          setReplyBody("");
                          setReplyTo(null);
                        },
                      );
                    }}
                    data-testid="note-reply-post"
                    className="min-h-mini rounded-lg bg-slate-900 px-2 py-1 text-[11px] font-medium text-white dark:bg-brand-600"
                  >
                    {M.postComment}
                  </button>
                </div>
              ) : null}
            </article>
          ))
        )}
      </div>

      {canUpdate && page ? (
        <div className="space-y-2 border-t border-slate-200/70 bg-slate-50/60 p-3.5 text-xs dark:border-slate-800/70 dark:bg-slate-900/40">
          {quote ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border-l-2 border-brand-500 bg-brand-50/70 px-2.5 py-1.5 text-[11px] text-slate-600 dark:bg-brand-600/15 dark:text-slate-300">
              <span className="truncate italic">{quote}</span>
              <button
                type="button"
                aria-label={actionsMessages.close}
                onClick={() => onQuote("")}
                className="inline-flex size-6 shrink-0 items-center justify-center rounded text-slate-400 hover:text-slate-700"
              >
                ×
              </button>
            </div>
          ) : null}
          <textarea
            rows={2}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={M.addComment}
            aria-label={M.addComment}
            className="w-full resize-none rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs focus:border-brand-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800"
          />
          <div className="flex items-center justify-between gap-2">
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as CommentStatus)}
              aria-label={M.status}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            >
              {COMMENT_STATUSES.map((key) => (
                <option key={key} value={key}>
                  {COMMENT_LABELS[key]}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                if (!body.trim()) return;
                const posted = status;
                onRun(
                  () =>
                    createPageCommentAction({
                      noteTabId: page.NoteTabId,
                      body,
                      quoteText: quote || null,
                      status: posted,
                    }),
                  () => {
                    setBody("");
                    onQuote("");
                    setFilter((current) => filterShowingPosted(current, posted));
                  },
                );
              }}
              data-testid="note-comment-post"
              className="min-h-mini rounded-lg bg-slate-900 px-3 py-1 text-[11px] font-medium text-white hover:opacity-90 dark:bg-brand-600"
            >
              {M.postComment}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Metadata({
  note,
  notebook,
  notebooks,
  words,
  canUpdate,
  canDelete,
  isExternal,
  metadata,
  onMetadata,
  onDeleteNote,
  onMoveToNotebook,
}: {
  note: NoteRow;
  notebook: NotebookWithNotes | null;
  notebooks: NotebookWithNotes[];
  words: number;
  canUpdate: boolean;
  canDelete: boolean;
  isExternal: boolean;
  metadata: NoteMetadataFields;
  onMetadata: (fields: NoteMetadataFields, save: boolean) => void;
  onDeleteNote: () => void;
  onMoveToNotebook: (notebookId: number | null) => void;
}) {
  const [tag, setTag] = useState("");
  const set = (patch: Partial<NoteMetadataFields>, save = true) =>
    onMetadata({ ...metadata, ...patch }, save);

  return (
    <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
      <div className="space-y-3.5">
        <div>
          <label className="mb-1 block text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
            {M.owner}
          </label>
          <input
            type="text"
            aria-label={M.owner}
            data-testid="note-owner"
            value={metadata.ownerName}
            readOnly={!canUpdate}
            onChange={(e) => set({ ownerName: e.target.value }, false)}
            className="w-full rounded-lg border border-slate-200 bg-transparent px-3 py-1.5 dark:border-slate-700"
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-1 block text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
              {M.status}
            </label>
            <select
              aria-label={M.status}
              data-testid="note-status"
              value={metadata.status}
              disabled={!canUpdate}
              onChange={(e) => set({ status: e.target.value as NoteStatus })}
              className="w-full rounded-lg border border-slate-200 bg-transparent px-2.5 py-1.5 dark:border-slate-700"
            >
              <option value="">—</option>
              {NOTE_STATUSES.map((key) => (
                <option key={key} value={key}>
                  {NOTE_STATUS_LABELS[key]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
              {M.target}
            </label>
            <input
              type="date"
              aria-label={M.target}
              data-testid="note-target"
              value={metadata.targetDate}
              disabled={!canUpdate}
              onChange={(e) => set({ targetDate: e.target.value })}
              className="w-full rounded-lg border border-slate-200 bg-transparent px-2 py-1.5 dark:border-slate-700"
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
            {M.notebooksAndNotes}
          </label>
          <select
            value={note.NotebookId ?? ""}
            disabled={!canUpdate}
            onChange={(e) => onMoveToNotebook(e.target.value ? Number(e.target.value) : null)}
            data-testid="note-notebook"
            aria-label={M.notebooksAndNotes}
            className="w-full rounded-lg border border-slate-200 bg-transparent px-2.5 py-1.5 dark:border-slate-700"
          >
            <option value="">{M.ungrouped}</option>
            {notebooks.map((shelf) => (
              <option key={shelf.NotebookId} value={shelf.NotebookId}>
                {shelf.Title}
              </option>
            ))}
          </select>
        </div>

        {note.ProjectId !== null ? (
          <div>
            <label className="mb-1 block text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
              {visibilityMessages.label}
            </label>
            <VisibilitySelect
              value={metadata.visibilityScope}
              disabled={!canUpdate}
              isExternal={isExternal}
              testId="note-visibility"
              ariaLabel={visibilityMessages.label}
              onChange={(visibilityScope) => set({ visibilityScope })}
              className="w-full rounded-lg border border-slate-200 bg-transparent px-2.5 py-1.5 dark:border-slate-700"
            />
            <p className="mt-1 text-[11px] text-slate-400">
              {metadata.visibilityScope === "Internal"
                ? visibilityMessages.internalHint
                : visibilityMessages.sharedHint}
            </p>
          </div>
        ) : null}

        <div>
          <label className="mb-1.5 block text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
            {M.tags}
          </label>
          <div className="mb-2 flex flex-wrap gap-1">
            {metadata.tags.map((value, index) => (
              <span
                key={`${value}-${index}`}
                className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] dark:bg-slate-800"
              >
                #{value}
                {canUpdate ? (
                  <button
                    type="button"
                    aria-label={`${actionsMessages.delete} ${value}`}
                    onClick={() => set({ tags: metadata.tags.filter((_, i) => i !== index) })}
                    className="relative inline-flex size-4 items-center justify-center text-slate-400 hover:text-rose-500 after:content-[''] after:absolute after:-inset-1.5"
                  >
                    ×
                  </button>
                ) : null}
              </span>
            ))}
          </div>
          {canUpdate ? (
            <input
              type="text"
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && tag.trim()) {
                  e.preventDefault();
                  set({ tags: [...metadata.tags, tag.trim()] });
                  setTag("");
                }
              }}
              placeholder={M.tags}
              aria-label={M.tags}
              data-testid="note-tags"
              className="w-full rounded-lg border border-slate-200 bg-transparent px-3 py-1.5 dark:border-slate-700"
            />
          ) : null}
        </div>

        <div className="flex justify-between border-t border-slate-100 pt-2 text-slate-500 dark:border-slate-800">
          <span>{M.wordCount}</span>
          <span
            className="font-semibold text-slate-700 tabular-nums dark:text-slate-200"
            title={M.wordsAndReadTime(words, readingMinutes(words))}
          >
            {words}
          </span>
        </div>

        <div className="space-y-2 border-t border-slate-100 pt-2 dark:border-slate-800">
          <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
            {M.revisions}
          </div>
          <div className="text-[11px]">
            <div className="flex justify-between font-medium">
              <span>{notebook?.Title ?? M.ungrouped}</span>
              <span className="text-slate-400">
                {formatDate(note.UpdatedAtUtc ?? note.CreatedAtUtc)}
              </span>
            </div>
            <div className="text-slate-400">{M.lastSaved}</div>
          </div>
        </div>

        {canDelete ? (
          <div className="border-t border-slate-100 pt-3 dark:border-slate-800">
            <button
              type="button"
              onClick={onDeleteNote}
              data-testid="note-delete"
              className="w-full rounded-lg border border-rose-200 px-3 py-1.5 text-[11px] font-medium text-rose-600 transition-colors hover:bg-rose-50 dark:border-rose-900/60 dark:text-rose-400 dark:hover:bg-rose-950/40"
            >
              {M.deleteNote}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
