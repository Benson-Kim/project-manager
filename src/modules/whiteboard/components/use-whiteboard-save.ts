"use client";

import { useCallback } from "react";
import { useDrawingSave } from "@/components/shell/use-drawing-save";
import { saveWhiteboardAction } from "../actions";
import { BOARD_JSON_MAX_LENGTH, type BoardScene } from "../model/scene";

export function useWhiteboardSave(
  whiteboardId: number,
  initialRowVer: number,
  board: BoardScene,
  enabled: boolean,
) {
  const write = useCallback(
    (next: BoardScene, rowVer: number) =>
      saveWhiteboardAction({ whiteboardId, board: next, rowVer }),
    [whiteboardId],
  );
  return useDrawingSave({
    drawing: board,
    initialRowVer,
    maxLength: BOARD_JSON_MAX_LENGTH,
    enabled,
    write,
  });
}
