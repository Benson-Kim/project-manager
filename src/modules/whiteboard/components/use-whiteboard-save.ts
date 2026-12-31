"use client";

import { useCallback, useState } from "react";
import { useDrawingSave } from "@/components/shell/use-drawing-save";
import { saveWhiteboardAction } from "../actions";
import { BOARD_JSON_MAX_LENGTH, type BoardScene } from "../model/scene";
import { quotaNotice } from "./quota-notice";

export function useWhiteboardSave(
  whiteboardId: number,
  initialRowVer: number,
  board: BoardScene,
  enabled: boolean,
  onStored: (board: BoardScene) => void,
  onProblem: (message: string) => void,
) {
  const [noticeQuota] = useState(() => quotaNotice(onProblem));
  const write = useCallback(
    async (next: BoardScene, rowVer: number) => {
      const result = await saveWhiteboardAction({ whiteboardId, board: next, rowVer });
      if (result.ok) onStored(next);
      noticeQuota(result);
      return result;
    },
    [whiteboardId, onStored, noticeQuota],
  );
  return useDrawingSave({
    drawing: board,
    initialRowVer,
    maxLength: BOARD_JSON_MAX_LENGTH,
    enabled,
    write,
  });
}
