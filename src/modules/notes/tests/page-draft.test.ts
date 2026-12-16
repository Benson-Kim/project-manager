import { describe, expect, it } from "vitest";
import { reconcileDraft, type PageDraft } from "../components/notebook/use-page-layout";
import { parsePageLayout } from "../schemas/page-layout";

const draft = (over: Partial<PageDraft> = {}): PageDraft => ({
  layout: parsePageLayout(null, null),
  title: "Minutes",
  status: "draft",
  dirty: false,
  rowVer: 4,
  rev: 0,
  ...over,
});

describe("reconcileDraft", () => {
  it("reads the stored page when the words on screen are all saved", () => {
    const stored = draft({ title: "Minutes, revised", rowVer: 5 });
    expect(reconcileDraft(draft(), stored, true)).toBe(stored);
  });

  it("reads the stored page when another page has been opened", () => {
    const stored = draft({ title: "Another page", rowVer: 1 });
    expect(reconcileDraft(draft({ dirty: true }), stored, false)).toBe(stored);
  });

  it("keeps unsaved words rather than taking them out from under the writer", () => {
    const current = draft({ title: "Half a sentence", dirty: true });
    expect(reconcileDraft(current, draft({ rowVer: 5 }), true)).toBe(current);
  });

  it("keeps the version unsaved words were written from when someone else saves the page", () => {
    // The refreshed row is that other save. Adopting its version would let these older words be
    // written straight over it; holding the version they came from has the save refused instead.
    const current = draft({ title: "Half a sentence", dirty: true, rowVer: 4 });
    const theirs = draft({ title: "Their wording", rowVer: 5 });
    expect(reconcileDraft(current, theirs, true).rowVer).toBe(4);
  });
});
