import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ACTION_ITEM_LAYOUTS,
  BUILT_IN_LAYOUT,
  DEFAULT_STYLE,
  fillTokens,
  LAYOUT_ALIGNMENTS,
  LAYOUT_HEADING_COLORS,
  LAYOUT_LINE_SPACINGS,
  LAYOUT_TEXT_SIZES,
  LAYOUT_TYPEFACES,
  PAGE_MARGINS,
  layoutJson,
  minutesLayoutSchema,
  moveSection,
  parseLayoutJson,
  PRINT_PAGE_NAMES,
  printPageName,
  resolveLayout,
  setField,
  setSection,
  setStyle,
  styleOf,
  templatesFor,
  type LayoutTemplateRow,
  type MinutesLayout,
} from "../schemas/print-layout";
import {
  createPrintTemplateSchema,
  setPrintLayoutSchema,
  updatePrintTemplateSchema,
} from "../schemas/print-template";
import { ME, PROJECT, render } from "./print-fixtures";

function positions(markup: string, testIds: string[]): number[] {
  return testIds.map((id) => markup.indexOf(`data-testid="${id}"`));
}

const TODAY_ORDER = [
  "print-present",
  "print-agenda-item",
  "print-summary",
  "print-custom-section",
  "print-conclusion",
  "print-carried-over",
  "print-action-items",
];

describe("the layout schema", () => {
  it("takes the built-in layout and gives back the same JSON it was given", () => {
    expect(minutesLayoutSchema.parse(BUILT_IN_LAYOUT)).toEqual(BUILT_IN_LAYOUT);
    expect(parseLayoutJson(layoutJson(BUILT_IN_LAYOUT))).toEqual(BUILT_IN_LAYOUT);
  });

  it.each([
    ["a key at the top", { ...BUILT_IN_LAYOUT, script: "x" }],
    ["a key in the page", { ...BUILT_IN_LAYOUT, page: { ...BUILT_IN_LAYOUT.page, margin: 4 } }],
    [
      "a key in the header",
      { ...BUILT_IN_LAYOUT, header: { ...BUILT_IN_LAYOUT.header, html: "<b>x</b>" } },
    ],
    [
      "a key in a section",
      {
        ...BUILT_IN_LAYOUT,
        sections: [{ key: "Agenda", visible: true, heading: null, style: "red" }],
      },
    ],
    ["an unknown field", { ...BUILT_IN_LAYOUT, fields: { secret: false } }],
    [
      "an unknown section",
      { ...BUILT_IN_LAYOUT, sections: [{ key: "Budget", visible: true, heading: null }] },
    ],
    [
      "a section twice",
      {
        ...BUILT_IN_LAYOUT,
        sections: [
          { key: "Agenda", visible: true, heading: null },
          { key: "Agenda", visible: false, heading: null },
        ],
      },
    ],
    ["another version", { ...BUILT_IN_LAYOUT, version: 2 }],
    ["another paper", { ...BUILT_IN_LAYOUT, page: { size: "A3", orientation: "portrait" } }],
  ])("refuses %s", (_name, layout) => {
    expect(minutesLayoutSchema.safeParse(layout).success).toBe(false);
  });

  it("still reads every layout saved before it had a look", () => {
    const stored = JSON.stringify(BUILT_IN_LAYOUT);
    expect(stored).not.toContain("style");
    expect(parseLayoutJson(stored)).toEqual(BUILT_IN_LAYOUT);
    expect(styleOf(BUILT_IN_LAYOUT)).toEqual(DEFAULT_STYLE);
  });

  it("takes a look with any of its keys, and keeps it when stored", () => {
    const layout = setStyle(BUILT_IN_LAYOUT, {
      typeface: "serif",
      margins: "wide",
      numberedHeadings: true,
    });
    expect(minutesLayoutSchema.safeParse({ ...BUILT_IN_LAYOUT, style: {} }).success).toBe(true);
    expect(parseLayoutJson(layoutJson(layout))?.style).toEqual({
      typeface: "serif",
      margins: "wide",
      numberedHeadings: true,
    });
    expect(styleOf(layout)).toEqual({
      ...DEFAULT_STYLE,
      typeface: "serif",
      margins: "wide",
      numberedHeadings: true,
    });
  });

  it.each([
    ["an unknown key", { font: "Comic Sans" }],
    ["free CSS", { css: "body{display:none}" }],
    ["a colour value", { headingColor: "#ff0000" }],
    ["a colour name outside the palette", { headingColor: "orange" }],
    ["a typeface outside the list", { typeface: "Papyrus" }],
    ["a text size outside the list", { textSize: "huge" }],
    ["a line spacing outside the list", { lineSpacing: "double" }],
    ["an alignment outside the list", { headerAlign: "justify" }],
    ["margins outside the list", { margins: "12mm" }],
    ["a number for margins", { margins: 12 }],
    ["text for a switch", { numberedHeadings: "yes" }],
    ["text for dividers", { sectionDividers: 1 }],
    ["action items as something else", { actionItems: "cards" }],
    ["a look that is not an object", "serif"],
  ])("refuses a look with %s", (_name, style) => {
    expect(minutesLayoutSchema.safeParse({ ...BUILT_IN_LAYOUT, style }).success).toBe(false);
    expect(parseLayoutJson(JSON.stringify({ ...BUILT_IN_LAYOUT, style }))).toBeNull();
  });

  it("takes every choice each list offers", () => {
    const lists = {
      typeface: LAYOUT_TYPEFACES,
      textSize: LAYOUT_TEXT_SIZES,
      lineSpacing: LAYOUT_LINE_SPACINGS,
      headingColor: LAYOUT_HEADING_COLORS,
      headerAlign: LAYOUT_ALIGNMENTS,
      margins: PAGE_MARGINS,
      actionItems: ACTION_ITEM_LAYOUTS,
    };
    for (const [key, values] of Object.entries(lists)) {
      for (const value of values) {
        const layout = { ...BUILT_IN_LAYOUT, style: { [key]: value } };
        expect(minutesLayoutSchema.safeParse(layout).success, `${key}=${value}`).toBe(true);
      }
    }
    for (const flag of ["numberedHeadings", "sectionDividers"]) {
      for (const value of [true, false]) {
        const layout = { ...BUILT_IN_LAYOUT, style: { [flag]: value } };
        expect(minutesLayoutSchema.safeParse(layout).success, `${flag}=${value}`).toBe(true);
      }
    }
  });

  it("carries the look and the page direction in every template and meeting save", () => {
    const layout = setStyle(
      { ...BUILT_IN_LAYOUT, page: { size: "Letter", orientation: "landscape" } },
      { typeface: "mono", actionItems: "list" },
    );
    const created = createPrintTemplateSchema.parse({ name: "Board", projectId: null, layout });
    const updated = updatePrintTemplateSchema.parse({
      minutesPrintTemplateId: 1,
      name: "Board",
      layout,
      rowVer: 1,
    });
    const kept = setPrintLayoutSchema.parse({ meetingId: 2, layout, rowVer: 1 });
    for (const sent of [created.layout, updated.layout, kept.layout]) {
      expect(sent?.page).toEqual({ size: "Letter", orientation: "landscape" });
      expect(sent?.style).toEqual({ typeface: "mono", actionItems: "list" });
    }
  });

  it("reads stored JSON that does not parse, or does not fit, as no layout", () => {
    expect(parseLayoutJson("{not json")).toBeNull();
    expect(parseLayoutJson(JSON.stringify({ ...BUILT_IN_LAYOUT, extra: 1 }))).toBeNull();
    expect(parseLayoutJson(null)).toBeNull();
  });

  it("adds a section an older layout did not list, shown and in its place", () => {
    const short = {
      ...BUILT_IN_LAYOUT,
      sections: [{ key: "ActionItems", visible: false, heading: null }],
    };
    const read = parseLayoutJson(JSON.stringify(short));
    expect(read?.sections.map((s) => s.key)).toEqual(BUILT_IN_LAYOUT.sections.map((s) => s.key));
    expect(read?.sections.at(-1)).toEqual({ key: "ActionItems", visible: false, heading: null });
  });

  it("checks the layout again in each action's input", () => {
    const bad = { ...BUILT_IN_LAYOUT, header: { ...BUILT_IN_LAYOUT.header, onload: "x" } };
    expect(setPrintLayoutSchema.safeParse({ meetingId: 2, layout: bad, rowVer: 1 }).success).toBe(
      false,
    );
    expect(
      createPrintTemplateSchema.safeParse({ name: "Board", projectId: null, layout: bad }).success,
    ).toBe(false);
    expect(
      updatePrintTemplateSchema.safeParse({
        minutesPrintTemplateId: 1,
        name: "Board",
        layout: BUILT_IN_LAYOUT,
        rowVer: 1,
        ownerUserId: 99,
      }).success,
    ).toBe(false);
    expect(setPrintLayoutSchema.safeParse({ meetingId: 2, layout: null, rowVer: 1 }).success).toBe(
      true,
    );
  });
});

describe("the tokens in a header or footer", () => {
  const values = { meetingTitle: "Board", meetingDate: "2026-03-02", projectName: "Bridge" };

  it("puts the meeting's title, date and project in", () => {
    expect(fillTokens("{meetingTitle} on {meetingDate} for {projectName}", values)).toBe(
      "Board on 2026-03-02 for Bridge",
    );
  });

  it("leaves anything else as it was typed", () => {
    expect(fillTokens("{unknown} {MeetingTitle} {meetingTitle", values)).toBe(
      "{unknown} {MeetingTitle} {meetingTitle",
    );
  });

  it("prints what was typed as text, never as markup", () => {
    const layout: MinutesLayout = {
      ...BUILT_IN_LAYOUT,
      header: { ...BUILT_IN_LAYOUT.header, title: '<img src=x onerror="alert(1)"> {projectName}' },
      footer: { text: "<script>alert(1)</script> {meetingDate}", showPageNumbers: false },
      sections: BUILT_IN_LAYOUT.sections.map((s) =>
        s.key === "Agenda" ? { ...s, heading: "<b>Items</b>" } : s,
      ),
    };
    const markup = render(layout);
    expect(markup).not.toContain("<img src=x");
    expect(markup).not.toContain("<script>");
    expect(markup).not.toContain("<b>Items</b>");
    expect(markup).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt; Bridge works");
    expect(markup).toContain("&lt;script&gt;alert(1)&lt;/script&gt; 2026-03-02");
    expect(markup).toContain("&lt;b&gt;Items&lt;/b&gt;");
  });
});

describe("the built-in layout", () => {
  it("prints the minutes in today's order", () => {
    const at = positions(render(BUILT_IN_LAYOUT), TODAY_ORDER);
    at.forEach((position, i) => expect(position, TODAY_ORDER[i]).toBeGreaterThanOrEqual(0));
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("prints the meeting's title, its details and every column, with no footer", () => {
    const markup = render(BUILT_IN_LAYOUT);
    expect(markup).toContain("Steering board");
    expect(markup).toContain("Room 2");
    expect(markup).toContain("Gary Cantrall");
    expect(markup).toContain('data-testid="print-follow-up"');
    expect(markup).not.toContain('data-testid="print-footer"');
    expect(markup).not.toContain('data-testid="print-logo"');
  });

  it("prints on the A4 portrait page with no numbers, as before", () => {
    expect(printPageName(BUILT_IN_LAYOUT)).toBe("minutes");
  });
});

describe("arranging the page", () => {
  it("prints the sections in the order chosen and leaves hidden ones out", () => {
    let layout = moveSection(BUILT_IN_LAYOUT, "ActionItems", -1)!;
    layout = setSection(layout, "Summary", { visible: false });
    const markup = render(layout);
    const [carried, actions] = positions(markup, ["print-carried-over", "print-action-items"]);
    expect(actions).toBeLessThan(carried);
    expect(markup).not.toContain('data-testid="print-summary"');
  });

  it("prints a section under its own heading", () => {
    const layout = setSection(BUILT_IN_LAYOUT, "ActionItems", { heading: "Who does what" });
    expect(render(layout)).toContain("Who does what");
  });

  it("leaves out a field that is hidden", () => {
    const markup = render(
      setField(setField(BUILT_IN_LAYOUT, "location", false), "followUps", false),
    );
    expect(markup).not.toContain("Room 2");
    expect(markup).not.toContain('data-testid="print-follow-up"');
  });

  it("does not move the first section up or the last one down", () => {
    expect(moveSection(BUILT_IN_LAYOUT, "Attendance", -1)).toBeNull();
    expect(moveSection(BUILT_IN_LAYOUT, "ActionItems", 1)).toBeNull();
  });

  it("names a page rule for every paper, turn, numbering and margin, and globals.css has each", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(PRINT_PAGE_NAMES).toHaveLength(24);
    expect(new Set(PRINT_PAGE_NAMES).size).toBe(24);
    for (const name of PRINT_PAGE_NAMES) expect(css, name).toContain(`@page ${name} {`);
    expect(
      printPageName({
        ...BUILT_IN_LAYOUT,
        page: { size: "Letter", orientation: "landscape" },
        footer: { text: "", showPageNumbers: true },
      }),
    ).toBe("minutesLetterLandscapeNumbered");
  });
});

describe("which layout a meeting prints in", () => {
  const template = (over: Partial<LayoutTemplateRow>, title: string): LayoutTemplateRow => ({
    MinutesPrintTemplateId: 1,
    OwnerUserId: ME,
    ProjectId: null,
    IsDefault: false,
    LayoutJson: layoutJson({ ...BUILT_IN_LAYOUT, header: { ...BUILT_IN_LAYOUT.header, title } }),
    ...over,
  });
  const personal = template({ MinutesPrintTemplateId: 1, IsDefault: true }, "Personal");
  const shared = template(
    { MinutesPrintTemplateId: 2, IsDefault: true, ProjectId: PROJECT, OwnerUserId: 99 },
    "Shared",
  );
  const elsewhere = template(
    { MinutesPrintTemplateId: 3, IsDefault: true, ProjectId: 8, OwnerUserId: 99 },
    "Elsewhere",
  );
  const own = layoutJson({
    ...BUILT_IN_LAYOUT,
    header: { ...BUILT_IN_LAYOUT.header, title: "Own" },
  });
  const resolve = (meetingLayoutJson: string | null, templates: LayoutTemplateRow[]) =>
    resolveLayout({ meetingLayoutJson, templates, projectId: PROJECT, userId: ME });

  it("takes the meeting's own layout first", () => {
    const { layout, source } = resolve(own, [personal, shared]);
    expect(layout.header.title).toBe("Own");
    expect(source).toEqual({ kind: "meeting" });
  });

  it("then the project's shared default, before the reader's own default", () => {
    const { layout, source } = resolve(null, [personal, shared]);
    expect(layout.header.title).toBe("Shared");
    expect(source).toEqual({ kind: "template", templateId: 2 });
  });

  it("then the reader's own default", () => {
    expect(resolve(null, [personal, elsewhere]).layout.header.title).toBe("Personal");
  });

  it("then the built-in layout", () => {
    expect(resolve(null, [elsewhere])).toEqual({
      layout: BUILT_IN_LAYOUT,
      source: { kind: "built-in" },
    });
  });

  it("passes over a stored layout that no longer reads", () => {
    const broken = template(
      { MinutesPrintTemplateId: 4, IsDefault: true, ProjectId: PROJECT },
      "x",
    );
    broken.LayoutJson = "{";
    expect(resolve("{", [broken, personal]).layout.header.title).toBe("Personal");
  });

  it("offers a meeting only the reader's own templates and its project's shared ones", () => {
    const someoneElses = template({ MinutesPrintTemplateId: 5, OwnerUserId: 99 }, "Theirs");
    expect(
      templatesFor([personal, shared, elsewhere, someoneElses], PROJECT, ME).map(
        (t) => t.MinutesPrintTemplateId,
      ),
    ).toEqual([1, 2]);
  });
});
