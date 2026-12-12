import type { PageOrientation } from "./schemas/print-layout";

/**
 * The page direction a reader picked for one meeting's printout. A reader who may change the
 * meeting keeps it in the meeting's layout; a reader who may not has it remembered in this browser,
 * for them and that meeting only.
 */

type DirectionStore = Pick<Storage, "getItem" | "setItem">;

export function directionKey(userId: number, meetingId: number): string {
  return `minutes-print-direction:${userId}:${meetingId}`;
}

/** A stored direction, or null for nothing stored or anything that is not a direction. */
export function readDirection(stored: string | null | undefined): PageOrientation | null {
  return stored === "portrait" || stored === "landscape" ? stored : null;
}

export function recallDirection(store: DirectionStore | null, key: string): PageOrientation | null {
  try {
    return readDirection(store?.getItem(key));
  } catch {
    return null;
  }
}

export function rememberDirection(
  store: DirectionStore | null,
  key: string,
  direction: PageOrientation,
): void {
  try {
    store?.setItem(key, direction);
  } catch {
    // A browser with storage turned off asks again next time.
  }
}

/**
 * The direction the printout takes: the one picked on this page, else (for a reader who may not
 * change the meeting) the one remembered for them, else the layout's own.
 */
export function printDirection({
  picked,
  remembered,
  layout,
  canEdit,
}: {
  picked: PageOrientation | null;
  remembered: PageOrientation | null;
  layout: PageOrientation;
  canEdit: boolean;
}): PageOrientation {
  return picked ?? (canEdit ? null : remembered) ?? layout;
}

/** "Keep for this meeting" is offered while the printout's direction is not the meeting's own. */
export function offersKeep({
  canEdit,
  shown,
  stored,
}: {
  canEdit: boolean;
  shown: PageOrientation;
  stored: PageOrientation;
}): boolean {
  return canEdit && shown !== stored;
}
