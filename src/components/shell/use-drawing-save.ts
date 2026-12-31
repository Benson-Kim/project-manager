"use client";

import { useCallback, useEffect, useRef } from "react";
import type { ActionResult } from "@/lib/action";
import { noteSessionResult } from "@/lib/auth/session-ended";
import { notifySaved } from "@/lib/cross-window";
import {
  useSerializedSave,
  type SerializedSaveStatus,
  type WithRowVer,
} from "@/lib/hooks/use-serialized-save";
import { onlineRetry } from "./retry-when-online";
import { registerSaveWork } from "./save-work";

export type SaveStatus = SerializedSaveStatus;

const AUTOSAVE_MS = 800;

/** Runs a write of the drawing's row under the version the editor holds, between its saves. */
export type { WithRowVer };

/**
 * Saves a drawing (a whiteboard, a process diagram) a moment after each change, one save at a time,
 * each under the version the last one returned. A conflict stops saving: someone else's version is
 * newer and only a reload shows it.
 */
export function useDrawingSave<TDrawing>({
  drawing,
  initialRowVer,
  maxLength,
  enabled,
  write,
}: {
  drawing: TDrawing;
  initialRowVer: number;
  /** The longest JSON the server takes. */
  maxLength: number;
  enabled: boolean;
  write: (drawing: TDrawing, rowVer: number) => Promise<ActionResult<{ RowVer: number }>>;
}) {
  const inFlight = useRef(false);
  const latest = useRef(drawing);
  useEffect(() => {
    latest.current = drawing;
  });

  const online = useRef<ReturnType<typeof onlineRetry> | null>(null);
  useEffect(() => {
    if (!enabled) return;
    online.current = onlineRetry(window);
    return online.current.watch();
  }, [enabled]);

  const persist = useCallback(
    async (next: TDrawing, rowVer: number) => {
      inFlight.current = true;
      online.current?.attempted();
      try {
        const result = await write(next, rowVer);
        noteSessionResult(result);
        return result;
      } finally {
        inFlight.current = false;
      }
    },
    [write],
  );

  const {
    status,
    saveNow: save,
    rowVer,
    withRowVer,
    reset,
  } = useSerializedSave({
    initialRowVer,
    value: drawing,
    enabled,
    maxJsonLength: maxLength,
    autosaveMs: AUTOSAVE_MS,
    persist,
    onSaved: (source) => notifySaved(undefined, source),
  });

  // Ctrl+S and the desktop app's Save write the drawing now, without waiting for the autosave.
  useEffect(() => {
    if (!enabled) return;
    return registerSaveWork(() => void save(latest.current));
  }, [enabled, save]);

  useEffect(() => {
    if (!enabled || status !== "failed") return;
    return online.current?.afterFailure(() => void save(latest.current));
  }, [enabled, status, save]);

  return {
    status,
    saveNow: save,
    /** The version this editor last wrote, for a rename or delete of the same row. */
    rowVer,
    withRowVer,
    reset,
  };
}
