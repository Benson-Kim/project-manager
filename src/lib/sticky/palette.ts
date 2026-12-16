import { messages } from "@/lib/messages";

/**
 * The sticky-note palette, shared by every sticky note in the app. The names are stored on the
 * row, so they never change meaning; the paper and ink are CSS tokens (globals.css), chosen so
 * the writing reads on its paper in either theme and in print.
 */
export const STICKY_COLORS = [
  "teal",
  "yellow",
  "orange",
  "purple",
  "sky",
  "red",
  "pink",
  "green",
  "forest",
  "gray",
] as const;

export type StickyColor = (typeof STICKY_COLORS)[number];

export interface StickyColorStyle {
  label: string;
  paperClass: string;
  swatchColor: string;
  inkColor: string;
}

const PAPER_CLASS: Record<StickyColor, string> = {
  teal: "bg-(--sticky-teal) text-(--sticky-teal-ink) border-(--sticky-teal-ink)/40",
  yellow: "bg-(--sticky-yellow) text-(--sticky-yellow-ink) border-(--sticky-yellow-ink)/40",
  orange: "bg-(--sticky-orange) text-(--sticky-orange-ink) border-(--sticky-orange-ink)/40",
  purple: "bg-(--sticky-purple) text-(--sticky-purple-ink) border-(--sticky-purple-ink)/40",
  sky: "bg-(--sticky-sky) text-(--sticky-sky-ink) border-(--sticky-sky-ink)/40",
  red: "bg-(--sticky-red) text-(--sticky-red-ink) border-(--sticky-red-ink)/40",
  pink: "bg-(--sticky-pink) text-(--sticky-pink-ink) border-(--sticky-pink-ink)/40",
  green: "bg-(--sticky-green) text-(--sticky-green-ink) border-(--sticky-green-ink)/40",
  forest: "bg-(--sticky-forest) text-(--sticky-forest-ink) border-(--sticky-forest-ink)/40",
  gray: "bg-(--sticky-gray) text-(--sticky-gray-ink) border-(--sticky-gray-ink)/40",
};

export const STICKY_COLOR_STYLES = Object.fromEntries(
  STICKY_COLORS.map((color) => [
    color,
    {
      label: messages.crossLinks.colors[color],
      paperClass: PAPER_CLASS[color],
      swatchColor: `var(--sticky-${color})`,
      inkColor: `var(--sticky-${color}-ink)`,
    },
  ]),
) as Record<StickyColor, StickyColorStyle>;

export const DEFAULT_STICKY_COLOR: StickyColor = "yellow";

/** The width of a sticky note, in CSS pixels, wherever one is placed. */
export const STICKY_NOTE_WIDTH = 192;

/** The width of the mark a note folds to. */
export const STICKY_MARK_WIDTH = 24;

/** How far down or across a note may be put, matching what the row can hold. */
export const STICKY_POS_MAX = 20_000;

/**
 * Where the next note goes when nobody has placed it yet: a tidy grid, so a new note never lands
 * on one already written.
 */
export function stickySeat(seat: number): { x: number; y: number } {
  const taken = Math.max(0, Math.trunc(seat));
  return { x: 24 + (taken % 4) * 208, y: 24 + Math.floor(taken / 4) * 148 };
}

/**
 * Colour names the notes page used before the palette was shared. A note saved under one of them
 * keeps the paper it was given.
 */
const RETIRED_NAMES: Record<string, StickyColor> = {
  amber: "yellow",
  indigo: "purple",
  mint: "green",
  rose: "pink",
  blue: "sky",
};

export function readStickyColor(raw: unknown): StickyColor {
  if (typeof raw !== "string") return DEFAULT_STICKY_COLOR;
  if ((STICKY_COLORS as readonly string[]).includes(raw)) return raw as StickyColor;
  return RETIRED_NAMES[raw] ?? DEFAULT_STICKY_COLOR;
}

/**
 * Where a sticky lands when it is put down at a point on the screen: the point is read against
 * the page's own area, with the note held by its middle, and kept inside that area. Without a
 * point — a menu reached by the keyboard, say — the next free seat is used instead.
 */
export function stickyPlaceAt(
  point: { x: number; y: number } | null,
  area: { left: number; top: number; width: number } | null,
  seat: number,
): { x: number; y: number } {
  if (!point || !area) return stickySeat(seat);
  const widest = Math.max(area.width - STICKY_NOTE_WIDTH, 0);
  return {
    x: clampPlace(point.x - area.left - STICKY_NOTE_WIDTH / 2, widest),
    y: clampPlace(point.y - area.top, STICKY_POS_MAX),
  };
}

/**
 * A note's left edge as it is drawn: where it was put, or against the page's right edge on a window
 * narrower than the one it was put on. The place it was given is kept for the wider window.
 */
export function stickyLeft(x: number, width: number = STICKY_NOTE_WIDTH): string {
  return `min(${x}px, max(0px, 100% - ${width}px))`;
}

/** Keeps a place on the page: never off the left or the top, never past what a row can hold. */
export function clampPlace(value: number, max: number = STICKY_POS_MAX): number {
  return Math.round(Math.min(Math.max(value, 0), Math.min(max, STICKY_POS_MAX)));
}
