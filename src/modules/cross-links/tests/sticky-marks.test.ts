import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messages } from "@/lib/messages";
import { AnchorSlot } from "../components/anchor-slot";
import {
  CrossLinkMenuContext,
  type CrossLinkMenuContextValue,
} from "../components/context-menu-bridge";
import { StickyMark } from "../components/sticky-mark";
import { INLINE_MARK_LIMIT, splitMarks, stickyMarkName } from "../components/sticky-mark-model";
import type { PageNoteItem } from "../schemas/page-note";
import { STICKY_COLORS } from "../schemas/location";

const FALLBACK = "Page note";

function render(element: React.ReactElement): string {
  return renderToStaticMarkup(element);
}

function note(pageNoteId: number, body: string): PageNoteItem {
  return {
    pageNoteId,
    moduleKey: "decisions",
    projectId: 2,
    entityId: 12,
    subEntityId: null,
    anchorKind: "record",
    anchorKey: "row:12",
    anchorLabel: "Approve vendor",
    body,
    color: "teal",
    href: "/projects/2/decisions?id=12#cl-row:12",
    createdBy: 4,
    createdAtUtc: "2026-11-27T09:00:00.000Z",
    updatedAtUtc: null,
    rowVer: 1,
  };
}

function context(notes: PageNoteItem[]): CrossLinkMenuContextValue {
  return {
    location: {
      moduleKey: "decisions",
      projectId: 2,
      entityId: null,
      subEntityId: null,
      anchorKind: "page",
      anchorKey: null,
    },
    pageLabel: "Decisions",
    pendingSource: null,
    links: [],
    notes,
    loading: false,
    currentUserId: 4,
    openAddPageNote: vi.fn(),
    startCrossLink: vi.fn(),
    completeCrossLink: vi.fn(),
    cancelPendingCrossLink: vi.fn(),
    openEditCrossLink: vi.fn(),
    openDeleteCrossLink: vi.fn(),
    openEditPageNote: vi.fn(),
    openDeletePageNote: vi.fn(),
    refresh: vi.fn(),
  };
}

function slot(notes: PageNoteItem[]): string {
  return render(
    React.createElement(
      CrossLinkMenuContext.Provider,
      { value: context(notes) },
      React.createElement(AnchorSlot, { anchorKind: "record", anchorKey: "row:12", entityId: 12 }),
    ),
  );
}

describe("sticky mark model", () => {
  it("shows up to four marks as they are", () => {
    for (let count = 0; count <= INLINE_MARK_LIMIT; count += 1) {
      const marks = Array.from({ length: count }, (_, index) => index);
      expect(splitMarks(marks)).toEqual({ shown: marks, hidden: [] });
    }
  });

  it("groups five anchors into three marks and two more", () => {
    const { shown, hidden } = splitMarks([1, 2, 3, 4, 5]);
    expect(shown).toEqual([1, 2, 3]);
    expect(hidden).toEqual([4, 5]);
  });

  it("names a mark by its note, then its title, then its target, then the fallback", () => {
    expect(stickyMarkName({ note: " Call Sam ", title: "T", target: "X" }, FALLBACK)).toBe(
      "Call Sam",
    );
    expect(stickyMarkName({ note: "  ", title: "Vendor link", target: "X" }, FALLBACK)).toBe(
      "Vendor link",
    );
    expect(stickyMarkName({ note: null, title: "", target: "SLA delay" }, FALLBACK)).toBe(
      "SLA delay",
    );
    expect(stickyMarkName({}, FALLBACK)).toBe(FALLBACK);
  });
});

describe("sticky mark", () => {
  it.each([...STICKY_COLORS])("paints a %s mark with its own colour and ink", (color) => {
    const html = render(React.createElement(StickyMark, { kind: "note", color }));
    expect(html).toContain(`data-sticky-color="${color}"`);
    expect(html).toContain(`bg-(--sticky-${color})`);
    expect(html).toContain(`var(--sticky-${color}-ink)`);
  });

  it("hides the mark from assistive technology, since the wrapper carries the name", () => {
    const html = render(React.createElement(StickyMark, { kind: "linked", color: "sky" }));
    expect(html).toContain('aria-hidden="true"');
  });

  it("folds the corner of a linked pair and of a page note", () => {
    for (const kind of ["linked", "note"] as const) {
      const html = render(React.createElement(StickyMark, { kind, color: "pink" }));
      expect(html).toContain(`data-sticky-mark="${kind}"`);
      expect(html).toContain("color-mix(in srgb, var(--sticky-pink), black 28%)");
      expect(html).not.toContain("border-dashed");
    }
  });

  it("marks only the linked pair with a dot", () => {
    const linked = render(React.createElement(StickyMark, { kind: "linked", color: "teal" }));
    const plain = render(React.createElement(StickyMark, { kind: "note", color: "teal" }));
    expect(linked).toContain("rounded-full");
    expect(plain).not.toContain("rounded-full");
  });

  it("draws a link that still waits for its other end dashed and flat", () => {
    const html = render(React.createElement(StickyMark, { kind: "waiting", color: "yellow" }));
    expect(html).toContain('data-sticky-mark="waiting"');
    expect(html).toContain("border-dashed");
    expect(html).not.toContain("color-mix");
    expect(html).not.toContain("rotate-1");
  });

  it("sizes the mark for the line, the strip and the dock", () => {
    const sizeOf = (size: "inline" | "strip" | "dock") =>
      render(React.createElement(StickyMark, { kind: "note", color: "gray", size }));
    expect(sizeOf("inline")).toContain("size-5");
    expect(sizeOf("strip")).toContain("size-7");
    expect(sizeOf("dock")).toContain("size-9");
  });

  it("shows the count on the grouping mark", () => {
    const html = render(React.createElement(StickyMark, { kind: "note", color: "gray", count: 2 }));
    expect(html).toContain("+2");
  });

  it("lifts only when motion is allowed", () => {
    const html = render(React.createElement(StickyMark, { kind: "note", color: "green" }));
    expect(html).toContain("motion-reduce:transition-none");
    expect(html).toContain("group-hover:rotate-0");
  });
});

describe("sticky marks in a row of a table", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {
      sessionStorage: {
        getItem: () => null,
        setItem: () => undefined,
        removeItem: () => undefined,
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps up to four notes as marks that carry their text for assistive technology", () => {
    const notes = [1, 2, 3, 4].map((id) => note(id, `Note number ${id}`));
    const html = slot(notes);
    for (const each of notes) {
      expect(html).toContain(`page-note-chip-${each.pageNoteId}`);
      expect(html).toContain(each.body);
    }
    expect(html).not.toContain("cross-link-more-marks");
  });

  it("shows three marks and a button for the other two when five notes share a row", () => {
    const notes = [1, 2, 3, 4, 5].map((id) => note(id, `Note number ${id}`));
    const html = slot(notes);
    expect(html.match(/data-testid="page-note-chip-\d+"/g)).toHaveLength(3);
    expect(html).toContain('data-testid="cross-link-more-marks"');
    expect(html).toContain(messages.crossLinks.moreMarks(2));
    expect(html).not.toContain("Note number 4");
  });
});
