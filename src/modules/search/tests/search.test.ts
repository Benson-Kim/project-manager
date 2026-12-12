import { describe, expect, it } from "vitest";
import { messages } from "@/lib/messages";
import {
  INDEXED_SEARCH_KINDS,
  SEARCH_DEFAULT_TOP_PER_KIND,
  SEARCH_KINDS,
  SEARCH_KIND_REGISTRY,
  SEARCH_BROWSE_MAX_PAGE,
  buildIndexedHref,
  buildSearchBrowseHref,
  buildSearchHref,
  buildSearchPageHref,
  globalSearchInput,
  groupSearchHits,
  parseBrowseParams,
  parseKindsParam,
  parseSearchQueryParams,
  searchBrowseInput,
  searchBrowsePageCount,
  searchHitSchema,
  searchProcRowSchema,
} from "../schemas/search";

describe("search schemas and registry", () => {
  it("trims query and rejects strings shorter than 2 or longer than 100 characters", () => {
    expect(globalSearchInput.safeParse({ q: " a " }).success).toBe(false);
    expect(globalSearchInput.safeParse({ q: "   " }).success).toBe(false);
    expect(globalSearchInput.safeParse({ q: "x".repeat(101) }).success).toBe(false);

    const ok = globalSearchInput.parse({ q: "  alpha  " });
    expect(ok.q).toBe("alpha");
    expect(ok.topPerKind).toBe(SEARCH_DEFAULT_TOP_PER_KIND);
  });

  it("normalizes and deduplicates kinds in canonical order", () => {
    const parsed = globalSearchInput.parse({
      q: "acme",
      kinds: ["supplier", "keyword", "supplier"],
    });
    expect(parsed.kinds).toEqual(["keyword", "supplier"]);
    expect(globalSearchInput.safeParse({ q: "acme", kinds: [] }).success).toBe(false);
    expect(globalSearchInput.safeParse({ q: "acme", kinds: ["lesson"] }).success).toBe(false);
  });

  it("buildSearchHref encodes query params safely and rejects invalid ids or projectless non-keywords", () => {
    expect(SEARCH_KIND_REGISTRY.keyword.buildHref(null, 19, "AC")).toBeNull();
    expect(() => SEARCH_KIND_REGISTRY.stakeholder.buildHref(null, 5, "Gary")).toThrow();
    expect(() => SEARCH_KIND_REGISTRY.supplier.buildHref(null, 5, "Acme")).toThrow();
    expect(() => buildSearchHref("keywords", 0, 5, "AC")).toThrow();
    expect(() => buildSearchHref("keywords", 2, -1, "AC")).toThrow();
    expect(() => buildSearchHref("keywords/../../etc", 2, 5, "AC")).toThrow();

    expect(SEARCH_KIND_REGISTRY.keyword.buildHref(2, 7, " 50% & more ")).toBe(
      "/projects/2/keywords?q=50%25%20%26%20more&id=7",
    );
    expect(SEARCH_KIND_REGISTRY.stakeholder.buildHref(14, 9, "Gary Cantrall")).toBe(
      "/projects/14/stakeholders?q=Gary%20Cantrall&id=9",
    );
    expect(SEARCH_KIND_REGISTRY.supplier.buildHref(26, 13, "info@gti.test")).toBe(
      "/projects/26/suppliers?q=info%40gti.test&id=13",
    );
  });

  it("enforces projectId === null invariant only for projectless keywords", () => {
    const projectlessKeyword = searchProcRowSchema.parse({
      Kind: "keyword",
      Id: 19,
      ProjectId: null,
      ProjectName: null,
      Title: "AC",
      Snippet: "   ",
    });
    expect(projectlessKeyword.ProjectId).toBeNull();
    expect(projectlessKeyword.Snippet).toBeNull();

    expect(
      searchProcRowSchema.safeParse({
        Kind: "stakeholder",
        Id: 1,
        ProjectId: null,
        ProjectName: null,
        Title: "Gary",
        Snippet: null,
      }).success,
    ).toBe(false);

    expect(
      searchProcRowSchema.safeParse({
        Kind: "supplier",
        Id: 1,
        ProjectId: 2,
        ProjectName: null,
        Title: "Fiverr",
        Snippet: null,
      }).success,
    ).toBe(false);

    expect(
      searchHitSchema.safeParse({
        kind: "keyword",
        id: 19,
        projectId: null,
        projectName: null,
        title: "AC",
        snippet: null,
        href: "/projects/2/keywords?q=AC&id=19",
      }).success,
    ).toBe(false);
  });

  it("groupSearchHits slices to topPerKind and sets hasMore when rawCount > topPerKind", () => {
    const makeKw = (id: number) => ({
      kind: "keyword" as const,
      id,
      projectId: 2,
      projectName: "Alpha",
      title: `Kw ${id}`,
      snippet: null,
      href: `/projects/2/keywords?q=Kw&id=${id}`,
    });
    const result = groupSearchHits("Kw", [makeKw(1), makeKw(2), makeKw(3)], undefined, 2);
    expect(result.groups.map((g) => g.kind)).toEqual([...SEARCH_KINDS]);
    expect(result.groups[0]).toEqual({
      kind: "keyword",
      hits: [makeKw(1), makeKw(2)],
      hasMore: true,
    });
    expect(result.groups[1]).toEqual({ kind: "stakeholder", hits: [], hasMore: false });
  });

  it("parseKindsParam and parseSearchQueryParams safely handle malformed and oversized URL params", () => {
    expect(parseKindsParam(undefined)).toEqual({ ok: true, kinds: undefined });
    expect(parseKindsParam("")).toEqual({ ok: true, kinds: undefined });
    expect(parseKindsParam("supplier, keyword")).toEqual({
      ok: true,
      kinds: ["keyword", "supplier"],
    });
    expect(parseKindsParam("keyword,")).toEqual({ ok: false });
    expect(parseKindsParam(",keyword")).toEqual({ ok: false });
    expect(parseKindsParam("keyword,,supplier")).toEqual({ ok: false });
    expect(parseKindsParam("unknown")).toEqual({ ok: false });

    expect(parseSearchQueryParams({})).toEqual({
      status: "empty",
      q: "",
      kinds: undefined,
      validationError: null,
    });
    expect(parseSearchQueryParams({ q: " a " })).toEqual({
      status: "too_short",
      q: "a",
      kinds: undefined,
      validationError: null,
    });
    expect(parseSearchQueryParams({ q: "x".repeat(101) })).toEqual({
      status: "invalid",
      q: "x".repeat(101),
      kinds: undefined,
      validationError: messages.search.maxLength,
    });
    expect(parseSearchQueryParams({ q: "test", kinds: "keyword," })).toEqual({
      status: "invalid",
      q: "test",
      kinds: undefined,
      validationError: messages.search.invalidKinds,
    });
    expect(parseSearchQueryParams({ q: "  Gary  ", kinds: "stakeholder" })).toEqual({
      status: "ready",
      q: "Gary",
      kinds: ["stakeholder"],
      validationError: null,
    });

    expect(buildSearchPageHref("  Gary ", ["stakeholder"])).toBe(
      "/search?q=Gary&kinds=stakeholder",
    );
    expect(buildSearchPageHref("Gary", SEARCH_KINDS)).toBe("/search?q=Gary");
  });
});

describe("search browse params", () => {
  it("reads a known kind and a valid page from the URL", () => {
    expect(parseBrowseParams({ browse: "stakeholder", page: "3" })).toEqual({
      kind: "stakeholder",
      page: 3,
    });
    expect(parseBrowseParams({ browse: ["supplier", "keyword"] })).toEqual({
      kind: "supplier",
      page: 1,
    });
  });

  it("is not a browse for a missing or unknown kind", () => {
    expect(parseBrowseParams({})).toBeNull();
    expect(parseBrowseParams({ browse: "" })).toBeNull();
    expect(parseBrowseParams({ browse: "lesson" })).toBeNull();
    expect(parseBrowseParams({ browse: "Stakeholder" })).toBeNull();
    expect(parseBrowseParams({ browse: "constructor" })).toBeNull();
  });

  it("falls back to page 1 for a page that is not a whole number in range", () => {
    for (const page of ["0", "-2", "1.5", "abc", "", "1e3x", String(SEARCH_BROWSE_MAX_PAGE + 1)]) {
      expect(parseBrowseParams({ browse: "keyword", page })).toEqual({ kind: "keyword", page: 1 });
    }
    expect(parseBrowseParams({ browse: "keyword", page: String(SEARCH_BROWSE_MAX_PAGE) })).toEqual({
      kind: "keyword",
      page: SEARCH_BROWSE_MAX_PAGE,
    });
  });

  it("builds a browse link that round-trips through the parser", () => {
    expect(buildSearchBrowseHref("stakeholder")).toBe("/search?browse=stakeholder");
    expect(buildSearchBrowseHref("supplier", 1)).toBe("/search?browse=supplier");
    expect(buildSearchBrowseHref("keyword", 4)).toBe("/search?browse=keyword&page=4");
    for (const kind of SEARCH_KINDS) {
      const url = new URL(buildSearchBrowseHref(kind, 2), "http://localhost");
      expect(parseBrowseParams(Object.fromEntries(url.searchParams))).toEqual({ kind, page: 2 });
    }
  });

  it("validates browse input and applies the default page and page size", () => {
    expect(searchBrowseInput.parse({ kind: "supplier" })).toEqual({
      kind: "supplier",
      page: 1,
      pageSize: 25,
    });
    expect(searchBrowseInput.safeParse({ kind: "lesson" }).success).toBe(false);
    expect(searchBrowseInput.safeParse({ kind: "keyword", page: 0 }).success).toBe(false);
    expect(searchBrowseInput.safeParse({ kind: "keyword", pageSize: 51 }).success).toBe(false);
    expect(searchBrowseInput.safeParse({ kind: "keyword", pageSize: 0 }).success).toBe(false);
  });

  it("counts at least one page, even with no records", () => {
    expect(searchBrowsePageCount(0, 25)).toBe(1);
    expect(searchBrowsePageCount(25, 25)).toBe(1);
    expect(searchBrowsePageCount(26, 25)).toBe(2);
    expect(searchBrowsePageCount(100, 10)).toBe(10);
  });
});

describe("indexed search kinds", () => {
  it("lists exactly the fifteen indexed kinds after the three existing ones", () => {
    expect(INDEXED_SEARCH_KINDS).toEqual([
      "project",
      "key-deliverable",
      "requirement",
      "risk-issue",
      "decision",
      "meeting",
      "note",
      "note-tab",
      "board",
      "board-card",
      "todo-item",
      "daily-activity",
      "assumption-constraint",
      "objective",
      "checklist",
    ]);
    expect(SEARCH_KINDS.slice(0, 3)).toEqual(["keyword", "stakeholder", "supplier"]);
    expect(new Set(SEARCH_KINDS).size).toBe(18);
  });

  it("gives every kind a label and a group heading", () => {
    for (const kind of SEARCH_KINDS) {
      expect(SEARCH_KIND_REGISTRY[kind].kind).toBe(kind);
      expect(SEARCH_KIND_REGISTRY[kind].label()).toBe(messages.search.kinds[kind]);
    }
  });

  it.each([
    ["project", 4, 4, "/projects/4"],
    ["key-deliverable", 4, 9, "/projects/4/deliverables?d=9"],
    ["requirement", 4, 9, "/projects/4/requirements?id=9"],
    ["risk-issue", 4, 9, "/projects/4/risks-issues?id=9"],
    ["decision", 4, 9, "/projects/4/decisions?id=9"],
    ["meeting", 4, 9, "/projects/4/meetings/9"],
    ["note", 4, 9, "/projects/4/notes/9"],
    ["note-tab", 4, 9, "/projects/4/notes"],
    ["board", 4, 9, "/projects/4/boards/9"],
    ["board-card", 4, 9, "/projects/4/boards"],
    ["todo-item", 4, 9, "/projects/4/todos?id=9"],
    ["daily-activity", 4, 9, "/projects/4/daily-activities?id=9"],
    ["assumption-constraint", 4, 9, "/projects/4/assumptions-constraints?id=9"],
    ["objective", 4, 9, "/projects/4/objectives?id=9"],
    ["checklist", 4, 9, "/projects/4/checklists?checklist=9"],
  ] as const)("links a %s hit to its page", (kind, projectId, id, href) => {
    expect(buildIndexedHref(kind, projectId, id)).toBe(href);
    expect(
      searchHitSchema.safeParse({
        kind,
        id,
        projectId,
        projectName: "Alpha",
        title: "Hit",
        snippet: null,
        href,
      }).success,
    ).toBe(true);
  });

  it("links a record with no project to the page that exists outside projects", () => {
    expect(buildIndexedHref("todo-item", null, 5)).toBe("/todo?id=5");
    expect(buildIndexedHref("daily-activity", null, 5)).toBe("/daily-activities?id=5");
    expect(buildIndexedHref("note", null, 5)).toBe("/notes/5");
    expect(buildIndexedHref("board", null, 5)).toBe("/boards/5");
    expect(buildIndexedHref("meeting", null, 5)).toBeNull();
    expect(() => buildIndexedHref("decision", null, 5)).toThrow();
    expect(() => buildIndexedHref("objective", 2, 0)).toThrow();
  });

  it("refuses a hit whose link leaves its project or the app", () => {
    const base = { kind: "decision", id: 9, projectName: "Alpha", title: "Hit", snippet: null };
    expect(
      searchHitSchema.safeParse({ ...base, projectId: 2, href: "/projects/23/decisions?id=9" })
        .success,
    ).toBe(false);
    expect(
      searchHitSchema.safeParse({ ...base, projectId: 2, href: "//evil.test/x" }).success,
    ).toBe(false);
    expect(
      searchHitSchema.safeParse({
        ...base,
        kind: "todo-item",
        projectId: null,
        projectName: null,
        href: "/projects/2/todos?id=9",
      }).success,
    ).toBe(false);
  });

  it("accepts the new kinds in the URL and the search input", () => {
    expect(parseKindsParam("note-tab,project")).toEqual({
      ok: true,
      kinds: ["project", "note-tab"],
    });
    expect(globalSearchInput.parse({ q: "plan", kinds: ["checklist"] }).kinds).toEqual([
      "checklist",
    ]);
  });
});
