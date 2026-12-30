import type { PortfolioProjectRow } from "../schemas/portfolio";
import { isOpenProject, sortPortfolio } from "./portfolio-health";

export const TICK_MS = 1_000;
export const TICKS_PER_PROJECT = 10;
const SWIPE_MIN_PX = 50;

export function panelProjects(rows: readonly PortfolioProjectRow[]): PortfolioProjectRow[] {
  return sortPortfolio(rows.filter(isOpenProject), "health");
}

/** Where the shown project is now; when it has left the list, whatever took its place. */
export function positionOf(
  projects: readonly { ProjectId: number }[],
  shown: { id: number | null; index: number },
): number {
  const found = projects.findIndex((p) => p.ProjectId === shown.id);
  return found >= 0 ? found : Math.max(0, Math.min(shown.index, projects.length - 1));
}

export function stepIndex(index: number, delta: number, length: number): number {
  return length === 0 ? 0 : (((index + delta) % length) + length) % length;
}

/** A leftward swipe asks for the next project, a rightward one for the previous. */
export function swipeStep(dx: number, dy: number): -1 | 0 | 1 {
  if (Math.abs(dx) <= SWIPE_MIN_PX || Math.abs(dx) <= Math.abs(dy)) return 0;
  return dx < 0 ? 1 : -1;
}

export interface ClockInputs {
  playing: boolean;
  /** The reader is pointing at, or working in, the project shown. */
  held: boolean;
  visible: boolean;
  /** A dialog that is not the panel's own is open. */
  dialogOpen: boolean;
}

export function shouldTick({ playing, held, visible, dialogOpen }: ClockInputs): boolean {
  return playing && visible && !held && !dialogOpen;
}

/** One tick of the clock; anything that stops it also gives the project its full time again. */
export function advanceClock(
  elapsed: number,
  inputs: ClockInputs,
): { elapsed: number; step: boolean } {
  if (!shouldTick(inputs)) return { elapsed: 0, step: false };
  const next = elapsed + 1;
  return next >= TICKS_PER_PROJECT ? { elapsed: 0, step: true } : { elapsed: next, step: false };
}
