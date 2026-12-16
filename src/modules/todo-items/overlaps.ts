import { messages } from "@/lib/messages";
import { slotEndText, slotTimes, type PlacedEntry, type Slot } from "./planner";

const P = messages.todoItems.planner;

/** How many side-by-side columns a group shows before it folds the rest behind a "+N" chip. */
export const OVERLAP_SHOWN_COLUMNS = 3;

/** How many overlapping items the add-to-calendar note names before "and N more". */
export const OVERLAP_NAMED = 3;

/**
 * One border and fill per column of an overlap group, from the theme's tone tokens, so blocks
 * side by side read apart. Colour is never the only signal: each block also carries its
 * position badge and its full title and times in its name. Classes are written out in full so
 * Tailwind sees them.
 */
export const OVERLAP_TONES = [
  "border-tone-blue-ink bg-tone-blue-soft text-tone-blue-ink",
  "border-tone-purple-ink bg-tone-purple-soft text-tone-purple-ink",
  "border-tone-green-ink bg-tone-green-soft text-tone-green-ink",
  "border-tone-orange-ink bg-tone-orange-soft text-tone-orange-ink",
] as const;

export function overlapTone(column: number): string {
  return OVERLAP_TONES[column % OVERLAP_TONES.length];
}

const hhmm = (value: string) => value.slice(11, 16);

/** What a block shows and says about where it sits among the blocks it shares time with. */
export interface OverlapBlockView {
  /** Shown at all; false for a block folded behind its group's "+N" chip. */
  shown: boolean;
  /** Only the start time fits: the group needs more than OVERLAP_SHOWN_COLUMNS columns. */
  narrow: boolean;
  /** The columns the shown blocks share the width by. */
  columns: number;
  /** Null for a block alone in its time; else the tone classes and its "1/3" badge. */
  tone: string | null;
  badge: string | null;
  /** The block's name for a screen reader and its tooltip. */
  label: string;
}

export function overlapBlockView<T extends Slot>(
  placed: PlacedEntry<T>,
  title: string,
): OverlapBlockView {
  const crowded = placed.columns > OVERLAP_SHOWN_COLUMNS;
  const grouped = placed.columns > 1;
  return {
    shown: !crowded || placed.column < OVERLAP_SHOWN_COLUMNS,
    narrow: crowded,
    columns: Math.min(placed.columns, OVERLAP_SHOWN_COLUMNS),
    tone: grouped ? overlapTone(placed.column) : null,
    badge: grouped ? P.overlapPosition(placed.column + 1, placed.columns) : null,
    label: P.blockLabel(
      title,
      hhmm(placed.entry.start),
      slotEndText(placed.entry),
      placed.overlaps,
    ),
  };
}

/** A group too wide to show whole: where its "+N" chip sits and every item it lists. */
export interface CrowdedGroup<T> {
  group: number;
  top: number;
  hidden: number;
  entries: PlacedEntry<T>[];
}

export function crowdedGroups<T extends Slot>(
  placed: readonly PlacedEntry<T>[],
): CrowdedGroup<T>[] {
  const byGroup = new Map<number, PlacedEntry<T>[]>();
  for (const item of placed) {
    if (item.columns <= OVERLAP_SHOWN_COLUMNS) continue;
    byGroup.set(item.group, [...(byGroup.get(item.group) ?? []), item]);
  }
  return [...byGroup.entries()].map(([group, entries]) => ({
    group,
    top: Math.min(...entries.map((item) => item.top)),
    hidden: entries.filter((item) => item.column >= OVERLAP_SHOWN_COLUMNS).length,
    entries: [...entries].sort((a, b) => a.top - b.top || a.column - b.column),
  }));
}

/**
 * The quiet note under the times in the add-to-calendar dialog: every overlap, the first
 * OVERLAP_NAMED by name and time, then "and N more". Null when nothing else is booked then.
 */
export function overlapNote(overlaps: readonly (Slot & { title: string })[]): string | null {
  if (overlaps.length === 0) return null;
  const named = overlaps.slice(0, OVERLAP_NAMED).map((item) => `${item.title} ${slotTimes(item)}`);
  const rest = overlaps.length - named.length;
  const names = rest > 0 ? `${named.join(", ")} ${P.andMore(rest)}` : named.join(", ");
  return P.alsoAtThisTime(names);
}
