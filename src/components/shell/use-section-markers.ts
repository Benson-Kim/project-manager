"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { onOtherWindowSaved } from "@/lib/cross-window";
import { dayInZone, resolveTimeZone } from "@/lib/local-time";
import { sectionContentListSchema, type SectionContent } from "@/lib/schemas/section-markers";
import {
  SEEN_STORAGE_KEY,
  currentRun,
  markerState,
  parseSeen,
  serializeSeen,
  withSeen,
  type PageMarkerState,
  type SeenStore,
} from "./section-markers";
import { debounced, watchOwnSaves } from "./section-marker-reload";

const SETTLE_MS = 300;
const TIMEOUT_MS = 5000;

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(SEEN_STORAGE_KEY);
  } catch {
    // Storage blocked: every page simply counts as not looked at.
    return null;
  }
}

function readStore(userId: number): SeenStore {
  const scope = {
    run: currentRun(document, location.protocol === "https:"),
    user: userId,
    day: dayInZone(resolveTimeZone()),
  };
  return parseSeen(readRaw(), scope);
}

function writeStore(store: SeenStore): void {
  try {
    window.localStorage.setItem(SEEN_STORAGE_KEY, serializeSeen(readRaw(), store));
  } catch {
    // Storage blocked: the mark lasts until this window reloads.
  }
}

/**
 * The marker state of each section of one project, or null while unknown. A page counts as looked
 * at only when it is opened or reloaded on screen, so a prefetch can never mark it. There is no
 * timer: a poll would be activity nobody performed.
 */
export function useSectionMarkers({
  projectId,
  userId,
  enabled,
  openSegment,
}: {
  projectId: number;
  userId: number;
  enabled: boolean;
  openSegment: string | null;
}): (segment: string) => PageMarkerState | null {
  const [loaded, setLoaded] = useState<{
    projectId: number;
    rows: ReadonlyMap<string, SectionContent>;
  } | null>(null);
  const [store, setStore] = useState<SeenStore | null>(null);
  const latest = useRef<typeof loaded>(null);

  const load = useCallback(
    /** Answers false when the opened page still has to be marked. */
    async (opened: string | null, signal: AbortSignal): Promise<boolean> => {
      try {
        const response = await fetch(`/api/projects/${projectId}/section-markers`, {
          cache: "no-store",
          signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
        });
        if (!response.ok) return false;
        const rows = sectionContentListSchema.parse(await response.json());
        if (signal.aborted) return false;
        const byKey = new Map(rows.map((row) => [row.key, row]));
        let next = readStore(userId);
        const row = opened === null ? undefined : byKey.get(opened);
        const visible = document.visibilityState === "visible";
        if (row && opened !== null && visible) {
          next = withSeen(next, projectId, opened, row.stamp);
          writeStore(next);
        }
        latest.current = { projectId, rows: byKey };
        setLoaded(latest.current);
        setStore(next);
        return !row || visible;
      } catch {
        // A count that fails shows no marker and leaves the menu as it was.
        return false;
      }
    },
    [projectId, userId],
  );

  useEffect(() => {
    if (!enabled) return;
    let abort = new AbortController();
    let toMark = openSegment;
    const run = () => {
      abort.abort();
      abort = new AbortController();
      void load(toMark, abort.signal).then((marked) => {
        if (marked) toMark = null;
      });
    };
    run();
    const later = debounced(run, SETTLE_MS);
    const onReturn = () => {
      if (document.visibilityState === "visible") later.schedule();
    };
    const afterSave = () => {
      toMark = openSegment;
      later.schedule();
    };
    const stopSaved = onOtherWindowSaved((event) => {
      if (event.projectId === null || event.projectId === projectId) afterSave();
    });
    const stopOwnSaved = watchOwnSaves({
      projectId,
      openShowsEmpty: () => {
        const known = latest.current;
        if (known?.projectId !== projectId) return true;
        return openSegment !== null && known.rows.get(openSegment)?.hasContent === false;
      },
      reload: afterSave,
    });
    const onStorage = (event: StorageEvent) => {
      if (event.key === SEEN_STORAGE_KEY) setStore(readStore(userId));
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    window.addEventListener("storage", onStorage);
    return () => {
      abort.abort();
      later.cancel();
      stopSaved();
      stopOwnSaved();
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("storage", onStorage);
    };
  }, [enabled, load, openSegment, projectId, userId]);

  return (segment) => {
    if (!enabled || !store || loaded?.projectId !== projectId) return null;
    const content = loaded.rows.get(segment);
    return content ? markerState(content, store.seen[projectId]?.[segment]) : null;
  };
}
