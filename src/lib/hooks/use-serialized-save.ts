"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ActionResult } from "@/lib/action";

export type SerializedSaveStatus =
  "saved" | "unsaved" | "saving" | "failed" | "conflict" | "tooLarge";

/** Runs another write of the same row under the version the editor holds, between its saves. */
export type WithRowVer = <T = { RowVer: number }>(
  task: (rowVer: number) => Promise<ActionResult<T>>,
) => Promise<ActionResult<T>>;

function extractRowVer(data: unknown): number | null {
  if (
    data &&
    typeof data === "object" &&
    "RowVer" in data &&
    typeof (data as { RowVer?: unknown }).RowVer === "number"
  ) {
    return (data as { RowVer: number }).RowVer;
  }
  return null;
}

export interface UseSerializedSaveOptions<T> {
  initialRowVer: number;
  value: T;
  enabled: boolean;
  maxJsonLength: number;
  autosaveMs?: number;
  serialize?: (value: T) => string;
  persist: (value: T, rowVer: number) => Promise<ActionResult<{ RowVer: number }>>;
  onSaved?: (source: "autosave" | "commit") => void;
  onConflict?: () => void;
}

/**
 * Shared debounced & coalesced optimistic-concurrency save hook (ARCH-13):
 * serializes writes under the latest RowVer, keeps `"unsaved"` active while newer edits arrive
 * during debounce or in-flight saves, clears dirty status when reverted back to the last saved
 * snapshot, stops queued flushes on 409/404 conflicts, and resyncs clean instances when server
 * props advance.
 */
export function useSerializedSave<T>({
  initialRowVer,
  value,
  enabled,
  maxJsonLength,
  autosaveMs = 800,
  serialize = JSON.stringify,
  persist,
  onSaved,
  onConflict,
}: UseSerializedSaveOptions<T>) {
  const rowVer = useRef(initialRowVer);
  const prevInitialRowVer = useRef(initialRowVer);
  const serializeRef = useRef(serialize);
  const persistRef = useRef(persist);
  const onSavedRef = useRef(onSaved);
  const onConflictRef = useRef(onConflict);

  const [initialJson] = useState(() => serialize(value));
  const savedJson = useRef(initialJson);
  const latest = useRef(value);
  const inFlight = useRef(false);
  const epochRef = useRef(0);
  const seqRef = useRef(0);
  const latestChangeAt = useRef(0);
  const queued = useRef<{ value: T; seq: number; changeAt: number } | null>(null);
  const stopped = useRef(false);
  const [status, setStatus] = useState<SerializedSaveStatus>("saved");
  const waiting = useRef<(() => void)[]>([]);
  const wake = () => {
    for (const resume of waiting.current.splice(0)) resume();
  };

  useEffect(() => {
    serializeRef.current = serialize;
    persistRef.current = persist;
    onSavedRef.current = onSaved;
    onConflictRef.current = onConflict;
    latest.current = value;
  });

  const save = useCallback(
    async (first: T): Promise<void> => {
      if (stopped.current) return;
      const epoch = epochRef.current;
      const seq = ++seqRef.current;
      const changeAt = latestChangeAt.current;
      if (inFlight.current) {
        queued.current = { value: first, seq, changeAt };
        return;
      }
      // Drop any older queued snapshot so a retried save never overwrites a newer explicit save.
      if (queued.current && queued.current.seq < seq) queued.current = null;

      let lastChangeAt = changeAt;
      try {
        let next: { value: T; seq: number; changeAt: number } | null = {
          value: first,
          seq,
          changeAt,
        };
        while (next !== null && !stopped.current && epoch === epochRef.current) {
          lastChangeAt = next.changeAt;
          const json = serializeRef.current(next.value);
          if (json.length > maxJsonLength) {
            queued.current = null;
            setStatus("tooLarge");
            return;
          }
          if (json !== savedJson.current) {
            inFlight.current = true;
            setStatus("saving");
            let result: ActionResult<{ RowVer: number }> | null = null;
            try {
              result = await persistRef.current(next.value, rowVer.current);
            } catch {
              result = null;
            } finally {
              if (epoch === epochRef.current) inFlight.current = false;
            }
            if (epoch !== epochRef.current) return;
            if (result?.ok) {
              rowVer.current = result.data.RowVer;
              savedJson.current = json;
              onSavedRef.current?.("autosave");
            } else if (result?.error.code === "CONFLICT" || result?.error.code === "NOT_FOUND") {
              stopped.current = true;
              queued.current = null;
              setStatus("conflict");
              onConflictRef.current?.();
              return;
            } else {
              queued.current = null;
              setStatus("failed");
              return;
            }
          }
          const pendingNext = queued.current;
          queued.current = null;
          next = pendingNext && pendingNext.seq > next.seq ? pendingNext : null;
        }
        if (epoch === epochRef.current && !stopped.current) {
          setStatus(
            latestChangeAt.current > lastChangeAt &&
              serializeRef.current(latest.current) !== savedJson.current
              ? "unsaved"
              : "saved",
          );
        }
      } finally {
        if (epoch === epochRef.current) inFlight.current = false;
        wake();
      }
    },
    [maxJsonLength],
  );

  const withRowVer: WithRowVer = useCallback(
    async (task) => {
      while (inFlight.current) {
        await new Promise<void>((resume) => waiting.current.push(resume));
      }
      const epoch = epochRef.current;
      inFlight.current = true;
      try {
        const result = await task(rowVer.current);
        if (epoch !== epochRef.current) return result;
        if (result.ok) {
          const nextRowVer = extractRowVer(result.data);
          if (nextRowVer !== null) rowVer.current = nextRowVer;
          onSavedRef.current?.("commit");
        } else if (result.error.code === "CONFLICT" || result.error.code === "NOT_FOUND") {
          stopped.current = true;
          queued.current = null;
          setStatus("conflict");
          onConflictRef.current?.();
        }
        return result;
      } finally {
        if (epoch === epochRef.current) {
          inFlight.current = false;
        }
        wake();
        const next = queued.current;
        queued.current = null;
        if (epoch === epochRef.current && next !== null && !stopped.current) {
          void save(next.value);
        }
      }
    },
    [save],
  );

  const reset = useCallback((nextValue: T, nextRowVer: number) => {
    epochRef.current += 1;
    rowVer.current = nextRowVer;
    prevInitialRowVer.current = nextRowVer;
    savedJson.current = serializeRef.current(nextValue);
    latest.current = nextValue;
    queued.current = null;
    stopped.current = false;
    inFlight.current = false;
    latestChangeAt.current += 1;
    setStatus("saved");
    wake();
  }, []);

  // Resync from refreshed server props only when the local editor is clean.
  useEffect(() => {
    if (initialRowVer === prevInitialRowVer.current) return;
    if (status !== "saved" || inFlight.current || stopped.current) return;
    prevInitialRowVer.current = initialRowVer;
    if (initialRowVer > rowVer.current) {
      rowVer.current = initialRowVer;
      savedJson.current = serializeRef.current(value);
    }
  }, [initialRowVer, value, status]);

  useEffect(() => {
    if (!enabled || stopped.current) return;
    const json = serializeRef.current(value);
    if (json === savedJson.current && !inFlight.current) {
      queued.current = null;
      setStatus((current) => (current === "conflict" || current === "saved" ? current : "saved"));
      return;
    }
    latestChangeAt.current += 1;
    setStatus((current) => (current === "saving" ? current : "unsaved"));
    const timer = setTimeout(() => void save(value), autosaveMs);
    return () => clearTimeout(timer);
  }, [value, enabled, autosaveMs, save]);

  useEffect(
    () => () => {
      if (
        enabled &&
        !stopped.current &&
        serializeRef.current(latest.current) !== savedJson.current
      ) {
        void save(latest.current);
      }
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

  const heldRowVer = useCallback(() => rowVer.current, []);

  return {
    status,
    saveNow: (snapshot: T = value) => save(snapshot),
    rowVer: heldRowVer,
    withRowVer,
    reset,
  };
}
