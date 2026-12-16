import {
  CROSS_LINK_MODULE_RULES,
  type CrossLinkAnchorKind,
  type CrossLinkModuleKey,
  type LocationAnchor,
} from "@/lib/cross-links/location";

export {
  ANCHOR_KEY_REGEX,
  buildLocationHref,
  CROSS_LINK_ANCHOR_KINDS,
  CROSS_LINK_MODULE_RULES,
  CROSS_LINK_MODULES,
  locationAnchorSchema,
  normalizeAnchorKey,
  type CrossLinkAnchorKind,
  type CrossLinkModuleKey,
  type LocationAnchor,
} from "@/lib/cross-links/location";

export { STICKY_COLORS } from "@/lib/sticky/palette";
export type { StickyColor } from "@/lib/sticky/palette";

export const CROSS_LINK_MAX_PER_LOCATION = 25;
export const CROSS_LINK_MAX_PER_PROJECT = 500;
export const PAGE_NOTE_MAX_PER_LOCATION = 20;
export const PAGE_NOTE_MAX_PER_PROJECT = 500;
export const CROSS_LINK_LIST_LIMIT = 1000;

export const MAX_LINK_TITLE_LEN = 120;
export const MAX_LINK_NOTE_LEN = 500;
export const MAX_PAGE_NOTE_LEN = 1000;
export const MAX_ENDPOINT_LABEL_LEN = 120;

function parsePositiveParam(raw: string | null): number | null {
  if (!raw || !/^[1-9]\d*$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 && n <= 2_147_483_647 ? n : null;
}

const PROJECT_SIMPLE_ROUTES: Readonly<Record<string, CrossLinkModuleKey>> = {
  objectives: "objectives",
  requirements: "requirements",
  "stakeholders/matrix": "stakeholders-matrix",
  stakeholders: "stakeholders",
  responsibility: "responsibility",
  suppliers: "suppliers",
  keywords: "keywords",
  calendar: "calendar",
  "questions-answers": "questions-answers",
  "parking-lot": "parking-lot",
  "assumptions-constraints": "assumptions-constraints",
  "risks-issues": "risks-issues",
  decisions: "decisions",
  "financials/project-math": "financials-project-math",
};

/**
 * Parses a relative Next.js route into a page-level LocationAnchor, or null when the route
 * is not in CROSS_LINK_MODULES (login, settings, kitchen-sink, print, projects directory, search).
 */
export function parseLocationFromHref(
  rawPathname: string,
  rawSearch = "",
  defaultEntityId: number | null = null,
): LocationAnchor | null {
  const pathname = (rawPathname.split("#")[0]?.split("?")[0] ?? "/").replace(/\/+$/, "") || "/";
  const qs = rawSearch.startsWith("?") ? rawSearch.slice(1) : rawSearch;
  const params = new URLSearchParams(qs);
  const queryId = parsePositiveParam(params.get("id"));
  const fallbackEntity = defaultEntityId && defaultEntityId > 0 ? defaultEntityId : null;

  const page = (
    moduleKey: CrossLinkModuleKey,
    projectId: number | null,
    entityId: number | null = null,
    subEntityId: number | null = null,
  ): LocationAnchor => ({
    moduleKey,
    projectId,
    entityId,
    subEntityId,
    anchorKind: "page",
    anchorKey: null,
  });

  if (pathname === "/") return page("dashboard", null);
  if (pathname === "/reports") return page("reports", null);
  if (pathname === "/daily-activities") return page("daily-activity", null, queryId);
  if (pathname === "/todo") return page("todo", null, queryId);
  if (pathname === "/boards") return page("board", null);
  if (pathname === "/notes") return page("note", null);
  if (pathname === "/whiteboard") {
    return page("whiteboard", null, parsePositiveParam(params.get("board")) ?? fallbackEntity);
  }

  const boardOnly = pathname.match(/^\/boards\/([1-9]\d*)$/);
  if (boardOnly) return page("board", null, Number(boardOnly[1]));

  const noteOnly = pathname.match(/^\/notes\/([1-9]\d*)$/);
  if (noteOnly) return page("note", null, Number(noteOnly[1]));

  const projMatch = pathname.match(/^\/projects\/([1-9]\d*)(?:\/(.*))?$/);
  if (!projMatch) return null;
  const projectId = parsePositiveParam(projMatch[1] ?? null);
  if (projectId === null) return null;
  const rest = projMatch[2] ?? "";

  if (!rest) return page("project-overview", projectId);
  if (rest.endsWith("/print")) return null;

  if (rest === "daily-activities") return page("daily-activity", projectId, queryId);
  if (rest === "todos") return page("todo", projectId, queryId);
  if (rest === "deliverables")
    return page("deliverables", projectId, parsePositiveParam(params.get("d")));
  if (rest === "deliverables/gantt") {
    return page("deliverables-gantt", projectId, parsePositiveParam(params.get("d")));
  }
  if (rest === "deliverables/canvas") {
    const canvasId = parsePositiveParam(params.get("canvas")) ?? fallbackEntity;
    const inspectId = canvasId ? parsePositiveParam(params.get("inspect")) : null;
    return page("deliverables-canvas", projectId, canvasId, inspectId);
  }
  if (rest === "whiteboard") {
    return page("whiteboard", projectId, parsePositiveParam(params.get("board")) ?? fallbackEntity);
  }
  if (rest === "bpmn") {
    return page("bpmn", projectId, parsePositiveParam(params.get("diagram")) ?? fallbackEntity);
  }
  if (rest === "checklists") {
    return page(
      "checklists",
      projectId,
      parsePositiveParam(params.get("checklist")) ?? fallbackEntity,
    );
  }
  if (rest === "meetings") return page("meetings", projectId);
  const meetingDetail = rest.match(/^meetings\/([1-9]\d*)$/);
  if (meetingDetail) return page("meetings", projectId, Number(meetingDetail[1]));

  if (rest === "boards") return page("board", projectId);
  const projBoard = rest.match(/^boards\/([1-9]\d*)$/);
  if (projBoard) return page("board", projectId, Number(projBoard[1]));

  if (rest === "notes") return page("note", projectId);
  const projNote = rest.match(/^notes\/([1-9]\d*)$/);
  if (projNote) return page("note", projectId, Number(projNote[1]));

  if (rest === "financials") {
    return page(
      "financials-budget",
      projectId,
      parsePositiveParam(params.get("f")) ?? fallbackEntity,
    );
  }
  const finTab = rest.match(/^financials\/(budget|monitoring|documents|settings)$/);
  if (finTab) {
    return page(
      `financials-${finTab[1]}` as CrossLinkModuleKey,
      projectId,
      parsePositiveParam(params.get("f")) ?? fallbackEntity,
    );
  }
  const finSheet = rest.match(/^financials\/([1-9]\d*)$/);
  if (finSheet) return page("financials-sheet", projectId, Number(finSheet[1]));

  const simple = PROJECT_SIMPLE_ROUTES[rest];
  if (simple) {
    const entity = CROSS_LINK_MODULE_RULES[simple].entity === "optional" ? queryId : null;
    return page(simple, projectId, entity);
  }

  return null;
}

export function isSameEndpoint(
  a: LocationAnchor & { passage?: { exact: string } | null },
  b: LocationAnchor & { passage?: { exact: string } | null },
): boolean {
  return (
    // Two passages on one page are two places (ADR-0074 §3.6).
    (a.passage?.exact ?? null) === (b.passage?.exact ?? null) &&
    a.moduleKey === b.moduleKey &&
    (a.projectId ?? null) === (b.projectId ?? null) &&
    (a.entityId ?? null) === (b.entityId ?? null) &&
    (a.subEntityId ?? null) === (b.subEntityId ?? null) &&
    (a.anchorKey ?? null) === (b.anchorKey ?? null)
  );
}

/**
 * Where a module keeps its rows as subentities (checklists), a row anchor captured as a
 * "record" is stored under the page's entity with the row in SubEntityId. Anything matching
 * a mounted slot has to ask for the same identity, or it finds nothing and the sticky is
 * lost. Leaves `rowsAreSubEntities` the single source for that rule.
 */
export function rowAnchorIdentity(
  moduleKey: CrossLinkModuleKey,
  anchorKind: CrossLinkAnchorKind,
  rowId: number | null,
  pageEntityId: number | null,
  subEntityId: number | null,
): { entityId: number | null; subEntityId: number | null } {
  if (CROSS_LINK_MODULE_RULES[moduleKey].rowsAreSubEntities && anchorKind === "record" && rowId) {
    return { entityId: pageEntityId, subEntityId: rowId };
  }
  return { entityId: rowId, subEntityId };
}

export function isWorkspaceScopedModule(moduleKey: CrossLinkModuleKey): boolean {
  return Boolean(CROSS_LINK_MODULE_RULES[moduleKey].workspaceScoped);
}

export function locationScopeKey(
  loc: Pick<LocationAnchor, "moduleKey" | "projectId" | "entityId">,
): string {
  return `${loc.moduleKey}:${loc.projectId ?? "none"}:${loc.entityId ?? "none"}`;
}

/**
 * Splits a relative address into its path and its query, the query written the one way
 * URLSearchParams writes it, so a page built on the server and the same page in the browser
 * always name their screen alike.
 */
export function splitHref(href: string): { pathname: string; search: string } {
  const cut = href.indexOf("?");
  if (cut === -1) return { pathname: href, search: "" };
  return {
    pathname: href.slice(0, cut),
    search: new URLSearchParams(href.slice(cut + 1)).toString(),
  };
}
