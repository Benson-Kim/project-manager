import { execProc } from "@/lib/db";
import {
  SEARCH_KIND_REGISTRY,
  globalSearchInput,
  groupSearchHits,
  searchBrowseInput,
  searchBrowseTotalSchema,
  searchHitSchema,
  searchProcRowSchema,
  type GlobalSearchInput,
  type GlobalSearchResult,
  type SearchBrowseInput,
  type SearchBrowseResult,
} from "../schemas/search";

/**
 * Global search repository — stored procedures only, zod row parsing
 * at the boundary, requests topPerKind + 1 per kind to compute hasMore
 * without an extra COUNT(*) scan.
 */
export async function searchGlobal(
  input: GlobalSearchInput,
  actorUserId: number,
): Promise<GlobalSearchResult> {
  const parsed = globalSearchInput.parse(input);
  const fetchTopPerKind = parsed.topPerKind + 1;
  const kindsParam = parsed.kinds ? parsed.kinds.join(",") : null;

  const rawRows = await execProc("usp_Search_Global", {
    ActorUserId: actorUserId,
    Search: parsed.q,
    Kinds: kindsParam,
    TopPerKind: fetchTopPerKind,
  });

  const hits = rawRows.map((raw) => {
    const row = searchProcRowSchema.parse(raw);
    const meta = SEARCH_KIND_REGISTRY[row.Kind];
    return searchHitSchema.parse({
      kind: row.Kind,
      id: row.Id,
      projectId: row.ProjectId,
      projectName: row.ProjectName,
      title: row.Title,
      snippet: row.Snippet,
      href: meta.buildHref(row.ProjectId, row.Id, parsed.q),
    });
  });

  return groupSearchHits(parsed.q, hits, parsed.kinds, parsed.topPerKind);
}

/**
 * Browse repository — one kind at a time, no search term, paged and counted in the database
 * by usp_Search_Browse with the same access rules and actor id as searchGlobal. A page past
 * the end returns no rows, so the count is then read from the first page.
 */
export async function searchBrowse(
  input: SearchBrowseInput,
  actorUserId: number,
): Promise<SearchBrowseResult> {
  const parsed = searchBrowseInput.parse(input);

  const fetchPage = (page: number, pageSize: number) =>
    execProc("usp_Search_Browse", {
      ActorUserId: actorUserId,
      Kind: parsed.kind,
      Page: page,
      PageSize: pageSize,
    });

  const rawRows = await fetchPage(parsed.page, parsed.pageSize);
  const meta = SEARCH_KIND_REGISTRY[parsed.kind];

  const hits = rawRows.map((raw) => {
    const row = searchProcRowSchema.parse(raw);
    return searchHitSchema.parse({
      kind: row.Kind,
      id: row.Id,
      projectId: row.ProjectId,
      projectName: row.ProjectName,
      title: row.Title,
      snippet: row.Snippet,
      href: meta.buildHref(row.ProjectId, row.Id, ""),
    });
  });

  let total = 0;
  if (rawRows.length > 0) {
    total = searchBrowseTotalSchema.parse(rawRows[0]).Total;
  } else if (parsed.page > 1) {
    const firstPage = await fetchPage(1, 1);
    total = firstPage.length > 0 ? searchBrowseTotalSchema.parse(firstPage[0]).Total : 0;
  }

  return { kind: parsed.kind, page: parsed.page, pageSize: parsed.pageSize, total, hits };
}
