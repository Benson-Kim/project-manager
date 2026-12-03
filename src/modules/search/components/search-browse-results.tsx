import { ListPager } from "@/components/ui/data-view/list-pager";
import { EmptyState } from "@/components/ui/states";
import { messages } from "@/lib/messages";
import {
  SEARCH_KIND_REGISTRY,
  searchBrowsePageCount,
  type SearchBrowseResult,
} from "../schemas/search";
import { SearchHitList } from "./search-hit-list";

export function SearchBrowseResults({ browse }: { browse: SearchBrowseResult }) {
  if (browse.total === 0) {
    return (
      <div data-testid="search-browse-empty">
        <EmptyState
          title={messages.search.browseEmptyTitle}
          body={messages.search.browseEmptyBody}
        />
      </div>
    );
  }

  const kindLabel = SEARCH_KIND_REGISTRY[browse.kind].label();
  return (
    <section
      aria-labelledby="search-browse-heading"
      data-testid="search-browse-results"
      className="flex flex-col gap-3"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="search-browse-heading" className="text-base font-semibold text-ink">
          {messages.search.browseHeading(kindLabel)}
        </h2>
        <span
          data-testid="search-browse-count"
          className="inline-flex items-center rounded-full border border-line bg-surface-raised px-2 py-0.5 text-xs font-medium text-ink-muted"
        >
          {messages.search.browseCount(browse.total)}
        </span>
      </div>
      <SearchHitList hits={browse.hits} />
      <ListPager
        page={browse.page}
        pages={searchBrowsePageCount(browse.total, browse.pageSize)}
        className="pt-2"
      />
    </section>
  );
}
