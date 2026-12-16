const PAGE_FETCH_CONCURRENCY = 6;

/**
 * Reads all pages of an alphabetical picker list up to `maxPages`.
 * Fetches page 1 first; when the first page reports `TotalCount`, fetches
 * remaining pages in bounded parallel batches instead of serially page-by-page.
 */
export async function fetchAllOptionPages<T>(options: {
  pageSize: number;
  maxPages: number;
  fetchPage: (page: number) => Promise<T[]>;
  getTotalCount?: (rows: T[]) => number | null | undefined;
}): Promise<T[]> {
  const { pageSize, maxPages, fetchPage, getTotalCount } = options;
  const firstPage = await fetchPage(1);
  if (firstPage.length < pageSize) return firstPage;

  const totalCount = getTotalCount?.(firstPage);
  if (typeof totalCount === "number") {
    if (firstPage.length >= totalCount) return firstPage;
    const lastPage = Math.min(maxPages, Math.ceil(totalCount / pageSize));
    if (lastPage <= 1) return firstPage;
    const remainingPages = Array.from({ length: lastPage - 1 }, (_, i) => i + 2);
    const all = [...firstPage];
    for (let i = 0; i < remainingPages.length; i += PAGE_FETCH_CONCURRENCY) {
      const chunk = remainingPages.slice(i, i + PAGE_FETCH_CONCURRENCY);
      const batches = await Promise.all(chunk.map(fetchPage));
      for (const batch of batches) all.push(...batch);
    }
    return all;
  }

  const all = [...firstPage];
  for (let page = 2; page <= maxPages; page++) {
    const batch = await fetchPage(page);
    all.push(...batch);
    if (batch.length < pageSize) break;
  }
  return all;
}
