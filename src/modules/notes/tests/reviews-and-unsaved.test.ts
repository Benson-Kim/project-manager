import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { messages } from "@/lib/messages";
import { commentsUnder, emptyComments, filterShowingPosted } from "../notebook/review-filter";

const comments = [
  { id: 1, StatusKey: "open" as const },
  { id: 2, StatusKey: "resolved" as const },
  { id: 3, StatusKey: "open" as const },
];

describe("the reviews drawer's filter", () => {
  it("shows every comment under All and only the matching ones under a status", () => {
    expect(commentsUnder(comments, "all").map((c) => c.id)).toEqual([1, 2, 3]);
    expect(commentsUnder(comments, "open").map((c) => c.id)).toEqual([1, 3]);
    expect(commentsUnder(comments, "approved")).toEqual([]);
  });

  it("moves to All after a post the current filter would hide", () => {
    expect(filterShowingPosted("resolved", "open")).toBe("all");
    expect(filterShowingPosted("approved", "needs-revision")).toBe("all");
  });

  it("keeps a filter that already shows the posted comment", () => {
    expect(filterShowingPosted("all", "open")).toBe("all");
    expect(filterShowingPosted("open", "open")).toBe("open");
  });

  it("tells an empty page apart from a filter that hides the comments", () => {
    expect(emptyComments("all", 0)).toEqual({ kind: "none" });
    expect(emptyComments("resolved", 0)).toEqual({ kind: "none" });
    expect(emptyComments("resolved", 2)).toEqual({ kind: "filtered", hidden: 2 });
  });

  it("names the filter when it hides every comment", () => {
    expect(messages.notes.noCommentsMarked("Resolved", 1)).toBe(
      "No comments marked Resolved. 1 comment is under All.",
    );
    expect(messages.notes.noCommentsMarked("Resolved", 3)).toBe(
      "No comments marked Resolved. 3 comments are under All.",
    );
  });
});

describe("posting a comment", () => {
  const drawer = readFileSync("src/modules/notes/components/notebook/reviews-drawer.tsx", "utf8");

  it("clears the text only once the post succeeds", () => {
    const post = drawer.slice(drawer.indexOf("createPageCommentAction({"));
    const onOk = post.slice(0, post.indexOf('data-testid="note-comment-post"'));
    expect(onOk).toMatch(/\(\) => \{\s*setBody\(""\);/);
    expect(drawer.slice(0, drawer.indexOf("createPageCommentAction({"))).not.toMatch(
      /setBody\(""\)/,
    );
  });

  it("clears a reply only once it is saved", () => {
    const reply = drawer.slice(drawer.indexOf("replyToPageCommentAction({"));
    expect(reply.slice(0, reply.indexOf("note-reply-post"))).toMatch(
      /\(\) => \{\s*setReplyBody\(""\);/,
    );
  });

  it("hands the success callback through to the notebook's runner", () => {
    const workspace = readFileSync("src/modules/notes/components/notebook/workspace.tsx", "utf8");
    expect(workspace).toMatch(/onRun=\{\(call, onOk\) => run\(call as never, onOk\)\}/);
  });
});

describe("saying what is unsaved", () => {
  const M = messages.notes;

  it("names the page, the notebook title, or both", () => {
    expect(M.unsavedWork("Kickoff", false)).toBe("Page “Kickoff” has edits that are not saved.");
    expect(M.unsavedWork(null, true)).toBe("The notebook title is not saved.");
    expect(M.unsavedWork("Kickoff", true)).toBe(
      "Page “Kickoff” has edits that are not saved. The notebook title is not saved.",
    );
  });

  it("falls back to the general wording when nothing is named", () => {
    expect(M.unsavedWork(null, false)).toBe(messages.feedback.unsavedChangesBody);
  });
});
