/** How long a point of the trail stays lit. */
export const TRAIL_MS = 450;

export type TrailPoint = { x: number; y: number; at: number };

export type TrailSegment = { from: TrailPoint; to: TrailPoint; strength: number };

/** The points still lit at `now`. */
export const litPoints = (points: readonly TrailPoint[], now: number): TrailPoint[] =>
  points.filter((point) => now - point.at < TRAIL_MS);

/** The trail as lines, each fainter the older it is. */
export function trailSegments(points: readonly TrailPoint[], now: number): TrailSegment[] {
  const lit = litPoints(points, now);
  return lit
    .slice(1)
    .map((to, i) => ({ from: lit[i]!, to, strength: 1 - (now - to.at) / TRAIL_MS }));
}

/** Runs `then` for a mouse or pen; a finger is followed by its touch events instead. */
export const unlessTouch =
  (then: () => void) =>
  (event: { pointerType: string }): void => {
    if (event.pointerType !== "touch") then();
  };

type Key = Pick<
  KeyboardEvent,
  "code" | "altKey" | "shiftKey" | "ctrlKey" | "metaKey" | "repeat" | "defaultPrevented"
>;

/** Alt+L, by the key's place, so it is the same key whatever the letter Alt makes of it. */
export const isLaserShortcut = (event: Key): boolean =>
  event.code === "KeyL" &&
  event.altKey &&
  !event.shiftKey &&
  !event.ctrlKey &&
  !event.metaKey &&
  !event.repeat &&
  !event.defaultPrevented;
