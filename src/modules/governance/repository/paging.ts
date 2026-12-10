/**
 * Reading a whole register, however long it has grown.
 *
 * The list procs page, and a report that quoted only the first page would undercount the very
 * projects that need it most. Every list proc returns `TotalCount` alongside its rows, so the
 * first page says how many there are; the rest are read until the register is complete.
 */

/** Stops a wrong or changing `TotalCount` from looping forever. */
const MAX_PAGES = 50;

export async function readAllPages<Row extends { TotalCount?: number }>(
  readPage: (page: number, pageSize: number) => Promise<Row[]>,
  pageSize: number,
): Promise<Row[]> {
  const rows = await readPage(1, pageSize);
  const total = rows[0]?.TotalCount ?? rows.length;
  for (let page = 2; rows.length < total && page <= MAX_PAGES; page += 1) {
    const next = await readPage(page, pageSize);
    if (next.length === 0) break;
    rows.push(...next);
  }
  return rows;
}
