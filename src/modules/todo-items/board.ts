/** The board's columns, apart from React. */

/** The column of to-dos with no status. */
export const NO_STATUS = "__none__";

/**
 * The columns in order: every status in the managed list, then "No status" and any retired
 * status still on a to-do, each only when some to-do has it.
 */
export function boardColumns(listed: readonly string[], present: readonly string[]): string[] {
  const columns = [...listed];
  const extra = [...new Set(present)].filter((s) => !columns.includes(s));
  const none = extra.includes(NO_STATUS);
  return [...columns, ...extra.filter((s) => s !== NO_STATUS).sort(), ...(none ? [NO_STATUS] : [])];
}
