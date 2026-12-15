import type { CommentStatus } from "../schemas/page-comment";

export type CommentFilter = CommentStatus | "all";

export function commentsUnder<T extends { StatusKey: CommentStatus }>(
  comments: readonly T[],
  filter: CommentFilter,
): T[] {
  return comments.filter((c) => filter === "all" || c.StatusKey === filter);
}

/** The filter to show once a comment is posted: the current one if it shows the comment, else All. */
export function filterShowingPosted(filter: CommentFilter, posted: CommentStatus): CommentFilter {
  return filter === "all" || filter === posted ? filter : "all";
}

/** Why the list is empty: no comments on the page, or a filter that hides the ones there are. */
export type EmptyComments = { kind: "none" } | { kind: "filtered"; hidden: number };

export function emptyComments(filter: CommentFilter, total: number): EmptyComments {
  return filter === "all" || total === 0 ? { kind: "none" } : { kind: "filtered", hidden: total };
}
