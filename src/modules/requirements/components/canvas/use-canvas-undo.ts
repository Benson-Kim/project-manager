"use client";

import { useCallback, useRef, useState } from "react";
import { dropStep, pushStep, takeStep } from "@/lib/undo-stack";
import type { CanvasUndo } from "../../canvas/undo";

type Step = CanvasUndo & { key: number };
type Applies = (step: CanvasUndo) => boolean;
type Back = (step: CanvasUndo) => CanvasUndo | null;

/** Remembers a step back; the call it returns forgets it again when the server refuses the change. */
export type Remember = (step: CanvasUndo | null) => () => void;

const emptied = (stack: Step[]): Step[] => (stack.length === 0 ? stack : []);

/**
 * The board changes Undo can take back and Redo can make again, oldest first. They live in this
 * window, and a new change drops what Redo had. `load` puts back the history kept across a reload
 * for one canvas, or none, and `loadedFor` names the canvas whose history the stacks now hold.
 */
export function useCanvasUndo() {
  const [undos, setUndos] = useState<Step[]>([]);
  const [redos, setRedos] = useState<Step[]>([]);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const next = useRef(0);

  const keyed = useCallback((step: CanvasUndo | null): Step | null => {
    return step ? { ...step, key: ++next.current } : null;
  }, []);

  const load = useCallback(
    (
      canvas: string,
      saved: { undos: readonly CanvasUndo[]; redos: readonly CanvasUndo[] } | null,
    ) => {
      const key = (step: CanvasUndo): Step => ({ ...step, key: ++next.current });
      setUndos(saved ? saved.undos.map(key) : emptied);
      setRedos(saved ? saved.redos.map(key) : emptied);
      setLoadedFor(canvas);
    },
    [],
  );

  const remember = useCallback<Remember>(
    (step) => {
      const kept = keyed(step);
      if (!kept) return () => {};
      setUndos((current) => pushStep(current, kept));
      setRedos([]);
      return () => setUndos((current) => dropStep(current, kept.key));
    },
    [keyed],
  );

  const undo = (applies: Applies, back: Back): CanvasUndo | null => {
    const { step, rest } = takeStep(undos, applies);
    setUndos(rest);
    if (step) setRedos((current) => pushStep(current, keyed(back(step))));
    return step;
  };

  const redo = (applies: Applies, back: Back): CanvasUndo | null => {
    const { step, rest } = takeStep(redos, applies);
    setRedos(rest);
    if (step) setUndos((current) => pushStep(current, keyed(back(step))));
    return step;
  };

  return {
    remember,
    load,
    loadedFor,
    undos,
    redos,
    canUndo: (applies: Applies) => undos.some(applies),
    canRedo: (applies: Applies) => redos.some(applies),
    undo,
    redo,
  };
}
