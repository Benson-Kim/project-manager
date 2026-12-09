import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth/provider";
import { messages } from "@/lib/messages";
import { takeUserSlot } from "@/lib/rate-limit";
import { SearchWorkspace } from "@/modules/search/components/search-workspace";
import { searchBrowse, searchGlobal } from "@/modules/search/repository/search";
import {
  SEARCH_DEFAULT_TOP_PER_KIND,
  buildSearchBrowseHref,
  parseBrowseParams,
  parseSearchQueryParams,
  searchBrowsePageCount,
  type GlobalSearchResult,
  type SearchBrowseResult,
  type SearchKind,
} from "@/modules/search/schemas/search";

export const metadata: Metadata = {
  title: `${messages.search.title} — ${messages.app.name}`,
};

/**
 * Global search across all accessible projects (keywords, stakeholders, suppliers).
 * Per-session SSR via auth.requireSession(); validates ?q= and ?kinds= safely
 * before touching SQL Server.
 */
export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth.requireSession();
  const raw = await searchParams;
  const parsed = parseSearchQueryParams(raw);

  const browse = parseBrowseParams(raw);

  let initialResult: GlobalSearchResult | null = null;
  let initialBrowse: SearchBrowseResult | null = null;
  let initialBrowseFailed: SearchKind | null = null;
  let initialError: string | null = null;
  let initialActionError = false;

  if ((browse || parsed.status === "ready") && !takeUserSlot("reads", session.userId).allowed) {
    initialError = messages.errors.RATE_LIMITED;
  } else if (browse) {
    try {
      initialBrowse = await searchBrowse(browse, session.userId);
    } catch {
      initialBrowseFailed = browse.kind;
    }
    if (initialBrowse && initialBrowse.hits.length === 0 && initialBrowse.total > 0) {
      redirect(
        buildSearchBrowseHref(
          browse.kind,
          searchBrowsePageCount(initialBrowse.total, initialBrowse.pageSize),
        ),
      );
    }
  } else if (parsed.status === "invalid") {
    initialError = parsed.validationError;
  } else if (parsed.status === "ready") {
    try {
      initialResult = await searchGlobal(
        {
          q: parsed.q,
          kinds: parsed.kinds,
          topPerKind: SEARCH_DEFAULT_TOP_PER_KIND,
        },
        session.userId,
      );
    } catch {
      initialActionError = true;
    }
  }

  return (
    <>
      <h1 className="sr-only">{messages.search.title}</h1>
      <div className="mt-3 flex flex-1 flex-col">
        <SearchWorkspace
          initialQuery={browse ? "" : parsed.q}
          initialKinds={parsed.kinds}
          initialResult={initialResult}
          initialBrowse={initialBrowse}
          initialBrowseFailed={initialBrowseFailed}
          initialPrompt={
            parsed.status === "empty" || parsed.status === "too_short" ? parsed.status : null
          }
          initialError={initialError}
          initialActionError={initialActionError}
        />
      </div>
    </>
  );
}
