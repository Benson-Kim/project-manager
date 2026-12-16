"use client";

import { useCallback } from "react";
import { useDrawingSave } from "@/components/shell/use-drawing-save";
import { saveDiagramAction } from "../actions";
import { DIAGRAM_LIMITS, type BpmnDiagram } from "../model/diagram";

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
