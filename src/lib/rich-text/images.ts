/**
 * The picture rule the sanitiser applies (ADR-0025): a stored image served by
 * the app's own file route, nothing else. Shared with the editor so pasted
 * markup can be judged in the browser without reaching sanitize-html, which
 * stays server-only (src/tests/rich-text-boundaries.test.ts).
 */
const ALLOWED_IMAGE_SRC = /^\/api\/files\/[1-9]\d*\?owner=(?:note|daily-activity)$/;
const ALLOWED_NOTE_IMAGE_SRC = /^\/api\/files\/[1-9]\d*\?owner=note$/;
const ALLOWED_ACTIVITY_IMAGE_SRC = /^\/api\/files\/[1-9]\d*\?owner=daily-activity$/;

export function isAllowedImageSrc(
  src: string | undefined,
  owner?: "note" | "daily-activity",
): boolean {
  const value = src ?? "";
  if (owner === "note") return ALLOWED_NOTE_IMAGE_SRC.test(value);
  if (owner === "daily-activity") return ALLOWED_ACTIVITY_IMAGE_SRC.test(value);
  return ALLOWED_IMAGE_SRC.test(value);
}

/** The smallest picture a resize may leave: below this there is nothing left to grab or read. */
export const IMAGE_MIN_WIDTH = 48;

/** Wider than any page the app prints, so a stored size can never blow a layout open. */
export const IMAGE_MAX_PIXELS = 4000;

const WHOLE_PIXELS = /^\d{1,4}$/;

/**
 * A picture's stored width or height (ADR-0078): whole pixels within bounds, as a string for the
 * HTML attribute. Anything else — a percentage, a unit, a decimal, a negative, a CSS declaration —
 * is not a size and is dropped, which is why the size travels as an attribute and never as style.
 */
export function imagePixels(value: string | number | undefined | null): string | null {
  const text = String(value ?? "").trim();
  if (!WHOLE_PIXELS.test(text)) return null;
  const pixels = Number(text);
  if (pixels < 1 || pixels > IMAGE_MAX_PIXELS) return null;
  return String(pixels);
}

/**
 * One keyboard step of a resize: a tenth of the current width, at least 16px, bounded below by
 * IMAGE_MIN_WIDTH and above by the width available to the picture (the same ceiling the drag
 * handles meet, since the editor never shows a picture wider than its own text).
 */
export function stepImageWidth(width: number, grow: boolean, available: number): number {
  const step = Math.max(16, Math.round(width / 10));
  const ceiling = Math.max(IMAGE_MIN_WIDTH, Math.min(available, IMAGE_MAX_PIXELS));
  const next = grow ? width + step : width - step;
  return Math.round(Math.min(Math.max(next, IMAGE_MIN_WIDTH), ceiling));
}
