"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ActionResult } from "@/lib/action";
import { notifySaved } from "@/lib/cross-window";
import { registerSaveWork } from "./save-work";

export type SaveStatus = "saved" | "unsaved" | "saving" | "failed" | "conflict" | "tooLarge";

const AUTOSAVE_MS = 800;

/** Runs a write of the drawing's row under the version the editor holds, between its saves. */
export type WithRowVer = <T extends { RowVer: number }>(
  task: (rowVer: number) => Promise<ActionResult<T>>,
) => Promise<ActionResult<T>>;

/**
 * Saves a drawing (a whiteboard, a process diagram) a moment after each change, one save at a time,
 * each under the version the last one returned. A conflict stops saving: someone else's version is
 * newer and only a reload shows it. `write` must keep its identity between renders.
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
  const rowVer = useRef(initialRowVer);
  const [initialJson] = useState(() => JSON.stringify(drawing));
  const savedJson = useRef(initialJson);
  const inFlight = useRef(false);
  const queued = useRef<TDrawing | null>(null);
  const stopped = useRef(false);
  const [status, setStatus] = useState<SaveStatus>("saved");
  const waiting = useRef<(() => void)[]>([]);
  const wake = () => {
    for (const resume of waiting.current.splice(0)) resume();
  };

  const save = useCallback(
    async (first: TDrawing): Promise<void> => {
      if (inFlight.current) {
        queued.current = first;
        return;
      }
      try {
        let next: TDrawing | null = first;
        while (next && !stopped.current) {
          const json = JSON.stringify(next);
          if (json.length > maxLength) return setStatus("tooLarge");
          if (json !== savedJson.current) {
            inFlight.current = true;
            setStatus("saving");
            const result = await write(next, rowVer.current).catch(() => null);
            inFlight.current = false;
            if (result?.ok) {
              rowVer.current = result.data.RowVer;
              savedJson.current = json;
              notifySaved();
            } else if (result?.error.code === "CONFLICT" || result?.error.code === "NOT_FOUND") {
              stopped.current = true;
              queued.current = null;
              return setStatus("conflict");
            } else {
              queued.current = null;
              return setStatus("failed");
            }
          }
          next = queued.current;
          queued.current = null;
        }
        if (!stopped.current) setStatus("saved");
      } finally {
        wake();
      }
    },
    [maxLength, write],
  );

  /**
   * Runs another write of the same row (a rename) between saves: it waits for a save in flight,
   * holds autosave while it runs, takes the row's new version, then saves what was drawn meanwhile.
   */
  const withRowVer: WithRowVer = async (task) => {
    while (inFlight.current) await new Promise<void>((resume) => waiting.current.push(resume));
    inFlight.current = true;
    try {
      const result = await task(rowVer.current);
      if (result.ok) {
        rowVer.current = result.data.RowVer;
        notifySaved();
      }
      return result;
    } finally {
      inFlight.current = false;
      wake();
      const next = queued.current;
      queued.current = null;
      if (next) void save(next);
    }
  };

  useEffect(() => {
    if (!enabled || stopped.current) return;
    if (JSON.stringify(drawing) === savedJson.current) return;
    setStatus((current) => (current === "saving" ? current : "unsaved"));
    const timer = setTimeout(() => void save(drawing), AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [drawing, enabled, save]);

  const latest = useRef(drawing);
  useEffect(() => {
    latest.current = drawing;
  });
  // Ctrl+S and the desktop app's Save write the drawing now, without waiting for the autosave.
  useEffect(() => {
    if (!enabled) return;
    return registerSaveWork(() => void save(latest.current));
  }, [enabled, save]);
  useEffect(
    () => () => {
      if (enabled && !stopped.current && JSON.stringify(latest.current) !== savedJson.current)
        void save(latest.current);
    },
    [enabled, save],
  );

  const pending = status === "unsaved" || status === "saving" || status === "failed";
  useEffect(() => {
    if (!pending) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending]);

  return {
    status,
    saveNow: (now: TDrawing = drawing) => save(now),
    /** The version this editor last wrote, for a rename or delete of the same row. */
    rowVer: () => rowVer.current,
    withRowVer,
  };
}
