import { boundsOfAll } from "./arrange";
import type { Size } from "./markup";
import { PAGE_CANVAS_UNIT, type MarkupShape } from "./schema";

/**
 * Marks on a notes page itself (ADR-0095): one canvas over the whole page, so a shape or a picture
 * sits among the words instead of in a box of its own. A mark's place is measured from the top
 * left of the writing, in parts of PAGE_CANVAS_UNIT pixels, so it is the same on screen, in print
 * and for a reader, and stays put as the page grows.
 */

/** The writing's width on a full page, in CSS pixels; a narrower page shows the marks smaller. */
export const PAGE_COLUMN = 708;

/** The surface page marks are measured on. */
export const PAGE_SURFACE: Size = {
  width: PAGE_CANVAS_UNIT,
  height: PAGE_CANVAS_UNIT,
  unit: PAGE_CANVAS_UNIT,
};

/** How far down the writing the marks reach, in pixels on a full page: the page makes room. */
export function marksBottom(marks: readonly MarkupShape[]): number {
  const box = boundsOfAll(marks, PAGE_SURFACE);
  return box ? Math.max(0, Math.ceil(box.y + box.h)) : 0;
}
