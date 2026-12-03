import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const components = "src/modules/meetings/components/";

function source(file: string): string {
  return readFileSync(components + file, "utf8").replace(/\r\n/g, "\n");
}

function printPage(): string {
  return readFileSync(
    "src/app/(print)/projects/[id]/meetings/[meetingId]/print/page.tsx",
    "utf8",
  ).replace(/\r\n/g, "\n");
}

function expectInOrder(text: string, markers: string[]): void {
  const at = markers.map((marker) => text.indexOf(marker));
  markers.forEach((marker, i) => expect(at[i], marker).toBeGreaterThanOrEqual(0));
  expect([...at].sort((a, b) => a - b)).toEqual(at);
}

describe("minutes layout", () => {
  it("runs agenda, summary, added sections, conclusion, the carry-over, then the actions", () => {
    expectInOrder(source("minutes-editor.tsx"), [
      'sectionKey="Agenda"',
      "{notes}",
      "<CustomSections",
      "{conclusion}",
      'data-testid="carried-over"',
      "<ActionItemsTable",
    ]);
  });

  it("shows this meeting's own open actions only in the action table", () => {
    expect(source("minutes-editor.tsx")).not.toContain('data-testid="open-actions"');
  });

  it("puts the add row at the foot of the action table", () => {
    expectInOrder(source("action-items-table.tsx"), ["<tbody", 'data-testid="action-add-row"']);
  });

  it("prints in the same order, with the actions last", () => {
    expectInOrder(printPage(), [
      'data-testid="print-agenda-item"',
      'data-testid="print-summary"',
      'data-testid="print-custom-section"',
      "M.conclusion)}",
      "<CarriedOverTable",
      'data-testid="print-action-items"',
    ]);
  });

  it("puts the Summary panel before the Conclusion panel", () => {
    expectInOrder(source("meeting-header-form.tsx"), [
      'titleKey="Summary"',
      'titleKey="Conclusion"',
    ]);
  });

  it("puts the Add section button above the added sections", () => {
    expectInOrder(source("minutes-sections.tsx"), [
      'data-testid="add-section"',
      'data-testid="custom-section"',
    ]);
  });

  it("gives a moved item its arrow back only once the move has been saved", () => {
    const text = source("minutes-editor.tsx");
    expect(text).toContain("if (!focusTarget || busy) return;");
    expect(text).toContain("}, [focusTarget, busy]);");
  });

  it("colours new action items green and follow-ups blue", () => {
    expect(source("action-items-table.tsx")).toContain("border-success bg-success-soft");
    expect(source("minutes-editor.tsx")).toContain("border-accent bg-accent-soft");
  });
});
