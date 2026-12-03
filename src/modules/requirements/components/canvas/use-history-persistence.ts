"use client";

import { useEffect, useRef } from "react";
import type { Board } from "../../canvas/history-persist";
import {
  browserHistoryStore,
  historyKey,
  loadHistory,
  saveHistory,
} from "../../canvas/history-store";
import type { CanvasUndo } from "../../canvas/undo";

type History = {
  undos: readonly CanvasUndo[];
  redos: readonly CanvasUndo[];
  loadedFor: string | null;
  load: (
    key: string,
    saved: { undos: readonly CanvasUndo[]; redos: readonly CanvasUndo[] } | null,
  ) => void;
};

/**
 * Keeps the undo history across a reload of this tab. It is read after the first render, since the
 * server has no storage and a different first render would not match, and written on every change
 * from then on: writing earlier, or while the stacks still hold another canvas, would replace the
 * saved history with the wrong one.
 */
export function useHistoryPersistence({
  userId,
  canvasId,
  history,
  items,
  links,
  lanes,
}: { userId: number; canvasId: number; history: History } & Board) {
  const key = historyKey(userId, canvasId);
  const { undos, redos, loadedFor, load } = history;
  const board = useRef<Board>({ items, links, lanes });

  useEffect(() => {
    board.current = { items, links, lanes };
  });

  useEffect(() => {
    load(key, loadHistory(browserHistoryStore, key, board.current, Date.now()));
  }, [key, load]);

  useEffect(() => {
    if (loadedFor !== key) return;
    saveHistory(browserHistoryStore, key, { undos, redos }, { items, links, lanes }, Date.now());
  }, [loadedFor, key, undos, redos, items, links, lanes]);
}
