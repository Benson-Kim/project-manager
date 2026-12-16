import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnchorSlot } from "../components/anchor-slot";
import {
  CrossLinkMenuContext,
  type CrossLinkMenuContextValue,
} from "../components/context-menu-bridge";
import { FoldedNote, StickyMark } from "../components/sticky-mark";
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
    posX: 24,
    posY: 24,
    href: "/projects/2/decisions?id=12#cl-row:12",
    createdBy: 4,
    createdAtUtc: "2026-11-27T09:00:00.000Z",
    updatedAtUtc: null,
    isHidden: false,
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
    rowOfLink: new Map(),
    notes,
    loading: false,
    currentUserId: 4,
    openAddPageNote: vi.fn(),
    startCrossLink: vi.fn(),
    completeCrossLink: vi.fn(),
    cancelPendingCrossLink: vi.fn(),
    openEditCrossLink: vi.fn(),
    openDeleteCrossLink: vi.fn(),
    changeCrossLink: vi.fn(),
    refresh: vi.fn(),
    setPassagePages: vi.fn(),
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
    const html = render(React.createElement(StickyMark, { kind: "more", color }));
    expect(html).toContain(`data-sticky-color="${color}"`);
    expect(html).toContain(`bg-(--sticky-${color})`);
    expect(html).toContain(`var(--sticky-${color}-ink)`);
  });

  it("hides the mark from assistive technology, since the wrapper carries the name", () => {
    const html = render(React.createElement(StickyMark, { kind: "note", color: "sky" }));
    expect(html).toContain('aria-hidden="true"');
  });

  it("folds the corner of a note and of the hidden count", () => {
    for (const kind of ["note", "more"] as const) {
      const html = render(React.createElement(StickyMark, { kind, color: "pink" }));
      expect(html).toContain(`data-sticky-mark="${kind}"`);
      expect(html).toContain("color-mix(in srgb, var(--sticky-pink), black 28%)");
      expect(html).not.toContain("border-dashed");
    }
  });

  it("draws a note folded away as a plain small note: folded corner, no dot, line size", () => {
    const html = render(React.createElement(StickyMark, { kind: "note", color: "yellow" }));
    expect(html).toContain('data-sticky-mark="note"');
    expect(html).toContain("bg-(--sticky-yellow)");
    expect(html).toContain("color-mix(in srgb, var(--sticky-yellow), black 28%)");
    expect(html).toContain("right-0 bottom-0");
    expect(html).toContain("size-5");
    expect(html).not.toContain("rounded-full");
  });

  it("puts a folded note where the note was, named so it can be opened again", () => {
    const html = render(
      React.createElement(FoldedNote, {
        label: "Ask Amina",
        color: "teal",
        x: 120,
        y: 48,
        testId: "folded",
        onOpen: () => {},
      }),
    );
    expect(html).toContain('aria-label="Show note: Ask Amina"');
    expect(html).toMatch(/left:\s*min\(120px,/);
    expect(html).toMatch(/top:\s*48px/);
    expect(html).toContain("size-6");
    expect(html).toContain('data-sticky-mark="note"');
    expect(html).toContain('data-sticky-color="teal"');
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
      render(React.createElement(StickyMark, { kind: "more", color: "gray", size }));
    expect(sizeOf("inline")).toContain("size-5");
    expect(sizeOf("strip")).toContain("size-7");
    expect(sizeOf("dock")).toContain("size-9");
  });

  it("shows the count on the grouping mark", () => {
    const html = render(React.createElement(StickyMark, { kind: "more", color: "gray", count: 2 }));
    expect(html).toContain("+2");
  });

  it("lifts only when motion is allowed", () => {
    const html = render(React.createElement(StickyMark, { kind: "more", color: "green" }));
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

  it("leaves notes off the row: a note is a sticky placed on the page, not a mark", () => {
    const html = slot([1, 2, 3, 4].map((id) => note(id, `Note number ${id}`)));
    expect(html).toContain('data-cl-slot-key="row:12"');
    expect(html).toContain('class="hidden"');
    expect(html).not.toContain("Note number 1");
  });
});
