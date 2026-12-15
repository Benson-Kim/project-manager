import { describe, expect, it } from "vitest";
import "@/lib/rich-text/sanitize";
import { escapeHtml, placeholderRanges, resolvePlaceholders } from "@/lib/rich-text/placeholders";
import {
  PAGE_PLACEHOLDER_NAMES,
  fillTemplate,
  sampleContext,
  type PagePlaceholderContext,
} from "../notebook/placeholders";
import { blankDraft, draftFromEntry, draftFromPage, draftInput } from "../notebook/template-draft";
import {
  libraryEntries,
  matchesTemplateSearch,
  templateLibrary,
  templateMenu,
} from "../notebook/template-library";
import { PAGE_TEMPLATES, STARTER_KEYS } from "../notebook/templates";
import { PAGE_FONT_SIZE_CHOICES } from "../schemas/page-layout";
import {
  createPageTemplateSchema,
  pageTemplateRefSchema,
  setStarterHiddenSchema,
  updatePageTemplateSchema,
  type PageTemplateRow,
} from "../schemas/page-template";

const context: PagePlaceholderContext = {
  today: "2026-12-11",
  projectName: "Bridge <North> & Co",
  notebookName: "Team",
  sectionName: "Planning",
  author: `Sam "O'Neil"`,
  pageTitle: "Old title",
};

describe("placeholder tokens", () => {
  it("escapes every value it puts into HTML", () => {
    expect(resolvePlaceholders("<p>{{name}}</p>", { name: `<img onerror="x">&'` }, "html")).toBe(
      "<p>&lt;img onerror=&quot;x&quot;&gt;&amp;&#39;</p>",
    );
    expect(escapeHtml("a&b")).toBe("a&amp;b");
  });

  it("leaves a value as it is in plain text", () => {
    expect(resolvePlaceholders("{{name}} notes", { name: "R&D <team>" }, "text")).toBe(
      "R&D <team> notes",
    );
  });

  it("keeps a token of an unknown name exactly as typed", () => {
    const text = "{{unknown}} {{ today }} {{1x}} {today} {{today}}";
    expect(resolvePlaceholders(text, { today: "2026-12-11" }, "html")).toBe(
      "{{unknown}} {{ today }} {{1x}} {today} 2026-12-11",
    );
  });

  it("never reads a name off the object's prototype", () => {
    expect(resolvePlaceholders("{{constructor}}{{toString}}", {}, "html")).toBe(
      "{{constructor}}{{toString}}",
    );
  });

  it("finds the tokens of known names only, with their places", () => {
    expect(placeholderRanges("a {{today}} b {{nope}}", new Set(["today"]))).toEqual([
      { name: "today", from: 2, to: 11 },
    ]);
  });
});

describe("filling a template in on a page", () => {
  it("fills the title as text and the body as escaped HTML, dates as YYYY-MM-DD", () => {
    const filled = fillTemplate(
      { title: "{{projectName}} {{today}}", html: "<p>{{projectName}} by {{author}}</p>" },
      context,
    );
    expect(filled.title).toBe("Bridge <North> & Co 2026-12-11");
    expect(filled.html).toBe("<p>Bridge &lt;North&gt; &amp; Co by Sam &quot;O&#39;Neil&quot;</p>");
  });

  it("gives the body the title the page will carry", () => {
    const filled = fillTemplate(
      { title: "Sync {{today}}", html: "<h2>{{pageTitle}}</h2>" },
      context,
    );
    expect(filled.html).toBe("<h2>Sync 2026-12-11</h2>");
  });

  it("keeps the page's own title when the template has none", () => {
    const filled = fillTemplate({ title: null, html: "<h2>{{pageTitle}}</h2>" }, context);
    expect(filled).toEqual({ title: null, html: "<h2>Old title</h2>" });
  });

  it("fills a value the page does not have with nothing, and keeps other tokens", () => {
    const filled = fillTemplate(
      { title: null, html: "<p>{{projectName}}|{{sectionName}}|{{budget}}</p>" },
      { ...context, projectName: null, sectionName: null },
    );
    expect(filled.html).toBe("<p>||{{budget}}</p>");
  });

  it("shows a date stored with a time as its day", () => {
    const filled = fillTemplate(
      { title: "{{today}}", html: "" },
      { ...context, today: "2026-01-05T00:00:00.000Z" },
    );
    expect(filled.title).toBe("2026-01-05");
  });

  it("puts a sample where the page has no value", () => {
    const sample = sampleContext({ today: "2026-12-11", projectName: null, author: "Ana" });
    expect(sample.author).toBe("Ana");
    expect(sample.projectName).not.toBe("");
    expect(sample.today).toBe("2026-12-11");
  });
});

const row = (over: Partial<PageTemplateRow>): PageTemplateRow => ({
  NotePageTemplateId: 1,
  Name: "A",
  Description: null,
  Title: null,
  FontFamily: "font-sans",
  FontSize: "15px",
  Html: "<p></p>",
  OwnerUserId: 7,
  ProjectId: null,
  ProjectName: null,
  CanEdit: true,
  UpdatedAtUtc: new Date("2026-12-01T00:00:00Z"),
  RowVer: 5,
  ...over,
});

describe("the templates one person has on one page", () => {
  const data = {
    templates: [
      row({ NotePageTemplateId: 3, Name: "zeta" }),
      row({ NotePageTemplateId: 4, Name: "Alpha" }),
      row({ NotePageTemplateId: 5, Name: "Shared B", ProjectId: 24, CanEdit: false }),
      row({ NotePageTemplateId: 6, Name: "Shared A", ProjectId: 24 }),
      row({ NotePageTemplateId: 7, Name: "Elsewhere", ProjectId: 99 }),
    ],
    hiddenStarters: ["decision-record"],
  };

  it("lists their own, then this project's shared ones, then the starters, each group in order", () => {
    const library = templateLibrary(data, 24);
    expect(library.map((g) => g.source)).toEqual(["own", "shared", "starter"]);
    expect(library[0]!.entries.map((e) => e.template.name)).toEqual(["Alpha", "zeta"]);
    expect(library[1]!.entries.map((e) => e.template.name)).toEqual(["Shared A", "Shared B"]);
    expect(library[2]!.entries.map((e) => e.starterKey)).toEqual([...STARTER_KEYS]);
  });

  it("never lists another project's shared template", () => {
    const names = libraryEntries(templateLibrary(data, 24)).map((e) => e.template.name);
    expect(names).not.toContain("Elsewhere");
    expect(templateLibrary(data, null)[1]!.entries).toEqual([]);
  });

  it("takes a hidden starter out of the menu and keeps it, marked, in the manager", () => {
    const library = templateLibrary(data, 24);
    const starter = library[2]!.entries.find((e) => e.starterKey === "decision-record")!;
    expect(starter.hidden).toBe(true);
    const menu = templateMenu(library);
    expect(menu[2]!.entries.map((e) => e.starterKey)).not.toContain("decision-record");
    expect(menu[2]!.entries).toHaveLength(STARTER_KEYS.length - 1);
  });

  it("lets a person change only what they may", () => {
    const entries = libraryEntries(templateLibrary(data, 24));
    const can = Object.fromEntries(entries.map((e) => [e.template.name, e.canEdit]));
    expect(can).toMatchObject({ Alpha: true, "Shared A": true, "Shared B": false });
    expect(entries.filter((e) => e.source === "starter").every((e) => !e.canEdit)).toBe(true);
  });

  it("finds a template by every word of a search", () => {
    const [entry] = templateLibrary(data, 24)[2]!.entries;
    expect(matchesTemplateSearch(entry!, "MEETING notes")).toBe(true);
    expect(matchesTemplateSearch(entry!, "meeting budget")).toBe(false);
    expect(matchesTemplateSearch(entry!, "  ")).toBe(true);
  });
});

describe("drafts", () => {
  const library = templateLibrary(
    {
      templates: [row({ NotePageTemplateId: 9, Name: "Mine", ProjectId: 24 })],
      hiddenStarters: [],
    },
    24,
  );
  const shared = library[1]!.entries[0]!;
  const starter = library[2]!.entries[0]!;

  it("edits a saved template at the newest version this window knows", () => {
    expect(draftFromEntry(shared, "edit")).toMatchObject({ id: 9, rowVer: 5, shared: true });
    expect(draftFromEntry(shared, "edit", { 9: 12 }).rowVer).toBe(12);
    expect(draftFromEntry(shared, "edit", { 9: 2 }).rowVer).toBe(5);
  });

  it("copies any template or starter as a new personal one", () => {
    expect(draftFromEntry(shared, "duplicate")).toMatchObject({
      id: null,
      rowVer: null,
      shared: false,
      name: "Mine (copy)",
    });
    expect(draftFromEntry(starter, "duplicate")).toMatchObject({
      id: null,
      name: "Meeting notes (copy)",
    });
  });

  it("makes a template of the page: its title, typeface, size and writing", () => {
    const draft = draftFromPage({
      title: "  Weekly sync ",
      layout: {
        fontFamily: "font-serif",
        fontSize: "17px",
        blocks: [
          { type: "flow", id: "b1", image: null, html: "<p>One</p>" },
          { type: "flow", id: "b2", image: null, html: "<p>Two</p>" },
        ],
        stickyNotes: [],
      },
    });
    expect(draft).toMatchObject({
      name: "Weekly sync",
      title: "Weekly sync",
      fontFamily: "font-serif",
      fontSize: "17px",
      html: "<p>One</p><p>Two</p>",
    });
  });

  it("shares a new template with the page's project only when asked", () => {
    expect(draftInput(blankDraft(), 24).projectId).toBeNull();
    expect(draftInput({ ...blankDraft(), shared: true }, 24).projectId).toBe(24);
  });
});

describe("the starters", () => {
  it("are neutral outlines, with no demo content", () => {
    const text = JSON.stringify(PAGE_TEMPLATES);
    for (const demo of ["Sector", "RFC-042", "Lorem", "Acme"]) expect(text).not.toContain(demo);
    expect(PAGE_TEMPLATES.map((t) => t.id)).toEqual([...STARTER_KEYS]);
  });

  it("use only placeholders the page knows, and sizes the page offers", () => {
    const known = new Set<string>(PAGE_PLACEHOLDER_NAMES);
    for (const starter of PAGE_TEMPLATES) {
      const tokens = `${starter.title ?? ""}${starter.html}`.match(/\{\{[^}]*\}\}/g) ?? [];
      for (const token of tokens) expect(known.has(token.slice(2, -2))).toBe(true);
      expect(PAGE_FONT_SIZE_CHOICES).toContain(starter.fontSize);
    }
  });

  it("each pass the template schema as they are", () => {
    for (const starter of PAGE_TEMPLATES) {
      const parsed = createPageTemplateSchema.safeParse({
        name: starter.name,
        description: starter.description,
        title: starter.title,
        fontFamily: starter.fontFamily,
        fontSize: starter.fontSize,
        html: starter.html,
        projectId: null,
      });
      expect(parsed.success).toBe(true);
    }
  });
});

describe("page template schemas", () => {
  const valid = {
    name: "Sync",
    description: null,
    title: null,
    fontFamily: "font-sans",
    fontSize: "15px",
    html: "<p>x</p>",
    projectId: null,
  };

  it("accept the limits and refuse one past them", () => {
    const at = {
      ...valid,
      name: "n".repeat(120),
      description: "d".repeat(300),
      title: "t".repeat(200),
    };
    expect(createPageTemplateSchema.safeParse(at).success).toBe(true);
    for (const patch of [
      { name: "n".repeat(121) },
      { description: "d".repeat(301) },
      { title: "t".repeat(201) },
      { html: `<p>${"x".repeat(100_000)}</p>` },
      { name: "  " },
      { fontFamily: "comic" },
      { fontSize: "16pt" },
      { projectId: 0 },
    ]) {
      expect(createPageTemplateSchema.safeParse({ ...valid, ...patch }).success).toBe(false);
    }
  });

  it("are strict: a key they do not know is refused", () => {
    expect(createPageTemplateSchema.safeParse({ ...valid, ownerUserId: 1 }).success).toBe(false);
    const { projectId: _scope, ...fields } = valid;
    expect(_scope).toBeNull();
    expect(
      updatePageTemplateSchema.safeParse({
        ...fields,
        notePageTemplateId: 1,
        rowVer: 1,
        projectId: 2,
      }).success,
    ).toBe(false);
    expect(
      pageTemplateRefSchema.safeParse({ notePageTemplateId: 1, rowVer: 1, x: 1 }).success,
    ).toBe(false);
    expect(
      setStarterHiddenSchema.safeParse({ starterKey: "retrospective", hidden: true, x: 1 }).success,
    ).toBe(false);
  });

  it("sanitise the body and take out pictures", () => {
    const parsed = createPageTemplateSchema.parse({
      ...valid,
      html: '<p onmouseover="x()">Hi</p><script>alert(1)</script><img src="/files/1"><p>{{today}}</p>',
    });
    expect(parsed.html).toBe("<p>Hi</p><p>{{today}}</p>");
  });

  it("trim names and keep a blank description as none", () => {
    const parsed = createPageTemplateSchema.parse({
      ...valid,
      name: "  Sync  ",
      description: "   ",
    });
    expect(parsed).toMatchObject({ name: "Sync", description: null });
  });
});
