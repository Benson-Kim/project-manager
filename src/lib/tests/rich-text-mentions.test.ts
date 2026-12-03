import { describe, expect, it } from "vitest";
import {
  GUEST_MENTION_ID,
  isMentionId,
  mentionId,
  mentionLabel,
  mentionedStakeholderIds,
} from "../rich-text/mentions";
import { sanitizeRichText } from "../rich-text/sanitize";

describe("mention ids", () => {
  it("takes a plain number and nothing else", () => {
    expect(isMentionId("12")).toBe(true);
    expect(isMentionId("0")).toBe(true);
    expect(["", " 12", "12 ", "+1", "-1", "1e3", "012", "1.5", null, undefined].map(isMentionId)) //
      .toEqual(Array(10).fill(false));
  });

  it("reads the id as a number, or nothing", () => {
    expect(mentionId("12")).toBe(12);
    expect(mentionId("x")).toBeNull();
  });
});

describe("the name a mention shows", () => {
  it("is one line, trimmed, and never long enough to hide markup", () => {
    expect(mentionLabel("  Gary   Cantrall \n")).toBe("Gary Cantrall");
    expect(mentionLabel("x".repeat(300))).toHaveLength(120);
  });
});

describe("who a saved document names", () => {
  const html =
    '<p>Over to <span data-mention="12">Gary Cantrall</span> and ' +
    '<span data-mention="4">Lucy Taylor</span>.</p>' +
    '<p><span data-mention="12">Gary Cantrall</span> again, with ' +
    `<span data-mention="${GUEST_MENTION_ID}">Ada Lovelace</span>.</p>`;

  it("lists each stakeholder once, in the order they appear", () => {
    expect(mentionedStakeholderIds(html)).toEqual([12, 4]);
  });

  it("leaves out a guest, who has nobody to tell", () => {
    expect(mentionedStakeholderIds(html)).not.toContain(GUEST_MENTION_ID);
  });

  it("finds nobody in text that names nobody", () => {
    expect(mentionedStakeholderIds("<p>an ordinary note</p>")).toEqual([]);
  });
});

describe("a mention through the sanitiser", () => {
  it("keeps the id and the name, and nothing else", () => {
    expect(sanitizeRichText('<p><span data-mention="12">Gary Cantrall</span></p>')).toBe(
      '<p><span data-mention="12">Gary Cantrall</span></p>',
    );
  });

  it("drops an id that is not a plain number, keeping the text", () => {
    const cleaned = sanitizeRichText('<p><span data-mention="12 OR 1=1">Gary</span></p>');
    expect(cleaned).not.toContain("data-mention");
    expect(cleaned).toContain("Gary");
  });

  it("keeps a name that looks like markup as text, never as a tag", () => {
    const cleaned = sanitizeRichText(
      '<p><span data-mention="12"><img src=x onerror=alert(1)></span></p>',
    );
    expect(cleaned).not.toContain("<img");
    expect(cleaned).not.toContain("onerror");
    expect(cleaned).toBe('<p><span data-mention="12"></span></p>');

    const escaped = sanitizeRichText(
      '<p><span data-mention="12">&lt;img src=x onerror=alert(1)&gt;</span></p>',
    );
    expect(escaped).toContain("&lt;img");
    expect(escaped).not.toContain("<img");
    expect(mentionedStakeholderIds(escaped)).toEqual([12]);
  });

  it("carries no event handler or link out of a mention", () => {
    const cleaned = sanitizeRichText(
      '<p><span data-mention="12" onclick="steal()" href="https://evil.test">Gary</span></p>',
    );
    expect(cleaned).toBe('<p><span data-mention="12">Gary</span></p>');
  });
});
