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
      "Summary: notes",
      "<CustomSections",
      "Conclusion: conclusion",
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
    expectInOrder(source("minutes-document.tsx"), [
      'data-testid="print-agenda-item"',
      'data-testid="print-summary"',
      'data-testid="print-custom-section"',
      'data-testid="print-conclusion"',
      "<CarriedOverTable",
      'data-testid="print-action-items"',
    ]);
  });

  it("prints through the one minutes document", () => {
    expect(printPage()).toContain("<MinutesPrintView");
    expect(source("minutes-print-view.tsx")).toContain("<MinutesDocument");
    expect(source("minutes-print-layout.tsx")).toContain("<MinutesDocument");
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

describe("the tick that marks an action done", () => {
  it("writes the status as it is ticked, and puts the action back when unticked", () => {
    const text = source("minutes-tree.tsx");
    expect(text).toContain("export function ActionDoneBox(");
    expect(text).toContain('data-testid="action-done"');
    expect(text).toContain('done ? "in-progress" : "completed"');
  });

  it("is on every list an action is shown in", () => {
    for (const file of ["minutes-tree.tsx", "action-items-table.tsx", "minutes-editor.tsx"]) {
      expect(source(file), file).toContain("<ActionDoneBox action={action} name={name} />");
    }
  });

  it("waits while a save is in flight, so one tick is not written twice", () => {
    expect(source("minutes-tree.tsx")).toContain("disabled={!canEdit || busy}");
  });
});

describe("naming the chair", () => {
  it("can be done before anybody's attendance has been marked", () => {
    const text = source("participants-panel.tsx");
    expect(text).toContain('data-testid="chair-select"');
    expect(text).not.toContain('onChair && attendance !== "none"');
  });
});

describe("a section title is changed where it is read", () => {
  it("opens the title's own form from a double-click or the keyboard", () => {
    const text = source("minutes-sections.tsx");
    expect(text).toContain("onDoubleClick={onEdit}");
    expect(text).toContain('event.key !== "Enter" && event.key !== " " && event.key !== "F2"');
  });

  it("has no Rename or Edit button beside a heading any more", () => {
    const text = source("minutes-sections.tsx");
    expect(text).not.toContain("{M.rename}");
    expect(text).not.toContain("{messages.actions.edit}");
  });

  it("names the form it opens for what it does, so Rename is not read out either", () => {
    expect(source("minutes-sections.tsx")).toContain("M.changeSectionTitle(title)");
    const strings = readFileSync("src/lib/messages.ts", "utf8");
    const meetings = strings.slice(
      strings.indexOf("  meetings: {"),
      strings.indexOf("  customColumns: {"),
    );
    expect(meetings).not.toMatch(/Rename/);
  });

  it("keeps the way back to a built-in section's own title", () => {
    expect(source("minutes-sections.tsx")).toContain("{M.resetSectionTitle}");
  });
});
