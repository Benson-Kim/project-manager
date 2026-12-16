/**
 * Reading a whole register, however long it has grown.
 *
 * The list procs page, and a report that quoted only the first page would undercount the very
 * projects that need it most. Every list proc returns `TotalCount` alongside its rows, so the
 * first page says how many there are; the rest are read until the register is complete.
 */

/** Stops a wrong or changing `TotalCount` from looping forever. */
const MAX_PAGES = 50;
const PAGE_CONCURRENCY = 4;

export async function readAllPages<Row extends { TotalCount?: number }>(
  readPage: (page: number, pageSize: number) => Promise<Row[]>,
  pageSize: number,
): Promise<Row[]> {
  const rows = await readPage(1, pageSize);
  const total = rows[0]?.TotalCount ?? rows.length;
  if (rows.length >= total || rows.length === 0) return rows;

  // Probe page 2 first so an inconsistent TotalCount stops after 2 calls on empty continuation.
  const pageTwo = await readPage(2, pageSize);
  if (pageTwo.length === 0) return rows;
  rows.push(...pageTwo);

  const lastPage = Math.min(MAX_PAGES, Math.ceil(total / pageSize));
  for (let start = 3; start <= lastPage && rows.length < total; start += PAGE_CONCURRENCY) {
    const batchPages: number[] = [];
    for (let offset = 0; offset < PAGE_CONCURRENCY && start + offset <= lastPage; offset += 1) {
      batchPages.push(start + offset);
    }
    const batch = await Promise.all(batchPages.map((page) => readPage(page, pageSize)));
    for (const next of batch) {
      if (next.length === 0) return rows;
      rows.push(...next);
    }
  }
  return rows;
}
