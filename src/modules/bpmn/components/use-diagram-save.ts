"use client";

import { useCallback } from "react";
import { useDrawingSave, type SaveStatus } from "@/components/shell/use-drawing-save";
import { saveDiagramAction } from "../actions";
import { DIAGRAM_LIMITS, type BpmnDiagram } from "../model/diagram";

/** Whether a refreshed row replaces the drawing on screen: only a newer one, and never unsaved work. */
export const takesNewerRow = (status: SaveStatus, heldRowVer: number, rowVer: number) =>
  status === "saved" && rowVer > heldRowVer;

export function useDiagramSave(
  diagramId: number,
  initialRowVer: number,
  diagram: BpmnDiagram,
  enabled: boolean,
) {
  const write = useCallback(
    (next: BpmnDiagram, rowVer: number) => saveDiagramAction({ diagramId, diagram: next, rowVer }),
    [diagramId],
  );
  return useDrawingSave({
    drawing: diagram,
    initialRowVer,
    maxLength: DIAGRAM_LIMITS.json,
    enabled,
    write,
  });
}
