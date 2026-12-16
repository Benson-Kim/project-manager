import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readWrittenText, type WrittenNode } from "@/lib/sticky/editable-text";
import { stickyTextParts } from "@/lib/sticky/text-links";

/**
 * Reading back a sticky note after it has been written on. The browser leaves its own markup
 * behind where Enter was pressed; the plain text of the element drops it, which filed a note of
 * several lines away as one run-together line and lost every folder path and address with it.
 */

const text = (value: string): WrittenNode => ({
  nodeName: "#text",
  nodeValue: value,
  childNodes: [],
});

const el = (nodeName: string, ...childNodes: WrittenNode[]): WrittenNode => ({
  nodeName,
  nodeValue: null,
  childNodes,
});

const surface = (...childNodes: WrittenNode[]) => el("DIV", ...childNodes);

describe("reading back what was written on a sticky note", () => {
  it("keeps a line break where one was typed", () => {
    expect(readWrittenText(surface(text("first"), el("BR"), text("second")))).toBe("first\nsecond");
  });

  it("keeps the lines when the browser wraps each in its own block", () => {
    expect(readWrittenText(surface(text("first"), el("DIV", text("second"))))).toBe(
      "first\nsecond",
    );
    expect(readWrittenText(surface(el("DIV", text("first")), el("DIV", text("second"))))).toBe(
      "first\nsecond",
    );
  });

  it("keeps a blank line between two lines", () => {
    expect(
      readWrittenText(surface(text("first"), el("DIV", el("BR")), el("DIV", text("third")))),
    ).toBe("first\n\nthird");
    expect(readWrittenText(surface(text("first"), el("BR"), el("BR"), text("third")))).toBe(
      "first\n\nthird",
    );
  });

  it("leaves out the break the browser parks at the end of a line", () => {
    expect(readWrittenText(surface(text("only"), el("BR")))).toBe("only");
    expect(readWrittenText(surface(el("DIV", text("only"), el("BR"))))).toBe("only");
  });

  it("ends a line once, however many blocks are wrapped around it", () => {
    // Pasted words arrive in blocks within blocks. Each of them ended the same line again, and
    // the note was filed away with blank lines through it that nobody had typed.
    expect(
      readWrittenText(surface(el("DIV", text("first")), el("DIV", el("DIV", text("second"))))),
    ).toBe("first\nsecond");
    expect(
      readWrittenText(
        surface(el("DIV", el("DIV", el("DIV", text("deep")))), el("P", text("after"))),
      ),
    ).toBe("deep\nafter");
  });

  it("ends a line once where a typed break meets a block", () => {
    expect(readWrittenText(surface(text("first"), el("BR"), el("DIV", text("second"))))).toBe(
      "first\nsecond",
    );
  });

  it("starts the words at the first of them, however the surface opens", () => {
    expect(readWrittenText(surface(el("DIV", el("BR")), el("DIV", text("first"))))).toBe("first");
  });

  it("reads through the spans and links the note's own words are drawn with", () => {
    expect(
      readWrittenText(
        surface(el("SPAN", text("see ")), el("A", text("here")), el("BR"), el("SPAN", text("x"))),
      ),
    ).toBe("see here\nx");
  });

  it("leaves a folder path on its own line a link to follow", () => {
    const written = readWrittenText(
      surface(text("plans"), el("DIV", text("C:\\Work\\Plans")), el("DIV", text("ask Ann"))),
    );
    expect(stickyTextParts(written).some((part) => part.kind === "path")).toBe(true);
  });
});

describe("the sticky note itself", () => {
  const source = readFileSync("src/components/ui/sticky-note.tsx", "utf8");

  /** The row of buttons across the note's head, from where it opens to the heading below it. */
  const buttonRow = () => {
    const start = source.indexOf('<div className="flex items-start justify-between');
    expect(start, "the row of buttons").toBeGreaterThan(-1);
    const end = source.indexOf("{heading ?", start);
    expect(end, "the heading below the row").toBeGreaterThan(start);
    return source.slice(start, end);
  };

  /** Every button on that row, however many it grows to hold. */
  const buttonsOnRow = () => {
    const buttons = buttonRow().split("<button").slice(1);
    expect(buttons.length, "the buttons on the row").toBeGreaterThanOrEqual(2);
    return buttons;
  };

  it("reads the words back a line at a time, never as plain text", () => {
    const blur = source.slice(source.indexOf("onBlur={"), source.indexOf("data-placeholder="));
    expect(blur).toContain("readWrittenText(event.currentTarget)");
    expect(blur).not.toContain("textContent");
  });

  it("is taken hold of by the strip across its top, not by the row of buttons", () => {
    // Ten colours fill that row, so a press on it both moved the note and picked a colour, and
    // the move — to where the note already was — reached the row first and undid the pick.
    const grip = source.slice(source.indexOf('data-sticky-grip=""'));
    expect(grip.slice(0, grip.indexOf(">"))).toContain(
      "onPointerDown={readOnly ? undefined : onDragStart}",
    );
    const row = buttonRow();
    expect(row.slice(0, row.indexOf("<button"))).not.toContain("onDragStart");
  });

  it("does not let its buttons take the writing focus", () => {
    // The note is kept when the writing stops, so a press that moved the focus would file the
    // note away a moment before it was coloured or taken away.
    for (const button of buttonsOnRow()) {
      expect(button).toMatch(
        /onMouseDown=\{\(event\)\s*=>\s*(?:event\.preventDefault\(\)|\{\s*event\.preventDefault\(\);)/,
      );
    }
  });
});
