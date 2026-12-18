/** Half a pixel: widths are fractions, and a row as wide as its buttons must still count as a fit. */
const SLACK = 0.5;

/**
 * How many of a row's buttons stay in it, counted from the first. All of them when they fit;
 * otherwise as many as leave room for the ⋮ that holds the rest, so the last go in first.
 */
export function fitActions(
  widths: readonly number[],
  { more, gap, room }: { more: number; gap: number; room: number },
): number {
  const all = widths.reduce((sum, width) => sum + width + gap, -gap);
  if (all <= room + SLACK) return widths.length;
  let used = more;
  let count = 0;
  for (const width of widths) {
    used += width + gap;
    if (used > room + SLACK) break;
    count += 1;
  }
  return Math.min(count, widths.length - 1);
}

/**
 * Where the keyboard goes when the row changes size under it: to ⋮ when the focused button moves
 * into it, to the first button that comes out when ⋮ goes away, and nowhere otherwise.
 * `focused` is the place of the focused button in the row, "more" for ⋮, or null.
 */
export function focusAfterFit(
  focused: number | "more" | null,
  { before, after, total }: { before: number; after: number; total: number },
): number | "more" | null {
  if (focused === null) return null;
  if (focused === "more") return after >= total ? Math.min(before, total - 1) : null;
  return focused >= after ? "more" : null;
}
