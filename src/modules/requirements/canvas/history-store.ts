import {
  HISTORY_VERSION,
  readHistory,
  restoreHistory,
  serializeHistory,
  type Board,
  type Stacks,
} from "./history-persist";
import type { CanvasUndo } from "./undo";

export const HISTORY_KEY_PREFIX = "pm:canvas-history:";

/** Where a history is kept. Any call may throw: storage can be blocked, full or missing. */
export interface HistoryStore {
  read(key: string): string | null;
  write(key: string, value: string): void;
  remove(key: string): void;
  keys(): string[];
}

/** One history per person and canvas, so the next person to use this tab never finds the last one's. */
export const historyKey = (userId: number, canvasId: number) =>
  `${HISTORY_KEY_PREFIX}v${HISTORY_VERSION}:${userId}:${canvasId}`;

/** This tab's session storage: it survives a reload and goes with the tab. */
export const browserHistoryStore: HistoryStore = {
  read: (key) => window.sessionStorage.getItem(key),
  write: (key, value) => window.sessionStorage.setItem(key, value),
  remove: (key) => window.sessionStorage.removeItem(key),
  keys: () =>
    Array.from(
      { length: window.sessionStorage.length },
      (_, i) => window.sessionStorage.key(i) ?? "",
    ),
};

/** Runs a storage call; without storage the history lives in memory only, as it always has. */
const attempt = <T>(action: () => T): T | null => {
  try {
    return action();
  } catch {
    return null;
  }
};

/** The saved history that still holds against the board, or null: nothing saved, unreadable or stale. */
export function loadHistory(
  store: HistoryStore,
  key: string,
  board: Board,
  now: number,
): { undos: CanvasUndo[]; redos: CanvasUndo[] } | null {
  const raw = attempt(() => store.read(key));
  if (raw === null) return null;
  const saved = readHistory(raw, now);
  if (!saved) {
    attempt(() => store.remove(key));
    return null;
  }
  return restoreHistory(saved, board);
}

/** Keeps the history for a reload, or forgets it when there is none; a failed write leaves no old copy. */
export function saveHistory(
  store: HistoryStore,
  key: string,
  stacks: Stacks,
  board: Board,
  now: number,
): void {
  try {
    const text = serializeHistory(stacks, board, now);
    if (text === null) store.remove(key);
    else store.write(key, text);
  } catch {
    attempt(() => store.remove(key));
  }
}

/** Forgets every canvas history in this tab, for whoever signed in: sign-out calls it. */
export function clearCanvasHistories(store: HistoryStore = browserHistoryStore): void {
  attempt(() => {
    for (const key of store.keys()) {
      if (key.startsWith(HISTORY_KEY_PREFIX)) store.remove(key);
    }
  });
}
