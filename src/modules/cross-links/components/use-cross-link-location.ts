"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { onOtherWindowSaved } from "@/lib/cross-window";
import type { CrossLinkItem, EndpointWithLabel } from "../schemas/cross-link";
import {
  isWorkspaceScopedModule,
  locationScopeKey,
  normalizeAnchorKey,
  parseLocationFromHref,
} from "../schemas/location";
import type { PageNoteItem } from "../schemas/page-note";
import type { StickyPreload } from "../schemas/sticky-preload";
import { readPageEntityFromDom, resolveFallbackPageLabel } from "./anchor-capture";
import { mountedSlotKey } from "./board-stickies";
import { RecordSaves, linkFrom } from "./record-saves";

const MARKER_SELECTOR = "[data-cl-slot-key], [data-cl-page-entity], [data-cl-page-label], h1";
const ATTRIBUTE_FILTER = [
  "data-cl-slot-key",
  "data-cl-entity-id",
  "data-cl-sub-entity-id",
  "data-cl-page-entity",
  "data-cl-page-label",
];

/**
 * Reads the screen's stickies over plain HTTP, not as a Server Action, so reads never
 * serialize ahead of user mutations.
 */
async function readLocationStickies(query: {
  moduleKey: string;
  projectId: number | null;
  entityId: number | null;
}): Promise<{ links: CrossLinkItem[]; notes: PageNoteItem[] } | null> {
  const params = new URLSearchParams({ moduleKey: query.moduleKey });
  if (query.projectId !== null) params.set("projectId", String(query.projectId));
  if (query.entityId !== null) params.set("entityId", String(query.entityId));
  try {
    const response = await fetch(`/api/cross-links/stickies?${params.toString()}`, {
      headers: { accept: "application/json" },
      cache: "no-store",
    });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    const payload = body as {
      ok?: boolean;
      data?: { links: CrossLinkItem[]; notes: PageNoteItem[] };
    };
    return payload.ok && payload.data ? payload.data : null;
  } catch {
    return null;
  }
}

function nodeHasCrossLinkMarker(node: Node): boolean {
  if (node.nodeType !== 1) return false;
  const el = node as Element;
  return el.matches(MARKER_SELECTOR) || el.querySelector(MARKER_SELECTOR) !== null;
}

function mutationAffectsCrossLinks(rec: MutationRecord): boolean {
  if (rec.type === "attributes") return true;
  if (rec.type === "characterData") {
    const parent = rec.target.parentElement;
    return Boolean(parent?.closest?.("h1, [data-cl-page-label]"));
  }
  for (const n of rec.addedNodes) {
    if (nodeHasCrossLinkMarker(n)) return true;
  }
  for (const n of rec.removedNodes) {
    if (nodeHasCrossLinkMarker(n)) return true;
  }
  return false;
}

/**
 * Tracks the active cross-link location, DOM anchor slots (coalesced per animation frame),
 * optimistic `RecordSaves` buffers, and sticky/cross-link fetches keyed strictly on primitive
 * scope fields (ARCH-08 / ARCH-13).
 */
export function useCrossLinkLocation({
  containerRef,
  pathname,
  search,
  stickies,
}: {
  containerRef: RefObject<HTMLDivElement | null>;
  pathname: string;
  search: string;
  stickies: StickyPreload | null;
}) {
  const [pageDomState, setPageDomState] = useState<{
    entityId: number | null;
    label: string | null;
    fallbackLabel: string;
  }>({ entityId: null, label: null, fallbackLabel: "Current page" });
  const [mountedAnchorKeys, setMountedAnchorKeys] = useState<Set<string>>(() => new Set());
  const [links, drawLinks] = useState<CrossLinkItem[]>(stickies?.links ?? []);
  const [notes, setNotes] = useState<PageNoteItem[]>(stickies?.notes ?? []);
  /** The links as last changed, for a press that also ends the writing on one of them. */
  const shownLinks = useRef(links);
  const setLinks = useCallback((next: (all: CrossLinkItem[]) => CrossLinkItem[]) => {
    shownLinks.current = next(shownLinks.current);
    drawLinks(shownLinks.current);
  }, []);
  const [linkSaves] = useState(
    () => new RecordSaves<CrossLinkItem>((link) => link.crossLinkId, linkFrom),
  );
  const [noteSaves] = useState(() => new RecordSaves<PageNoteItem>((note) => note.pageNoteId));
  const [loading, setLoading] = useState(false);
  /** The scope the page already came with, spent the first time that scope is asked for. */
  const preloadedScope = useRef(stickies?.scopeKey ?? null);
  const prevScopeRef = useRef<string | null>(stickies?.scopeKey ?? null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const location = useMemo(
    () => parseLocationFromHref(pathname, search, pageDomState.entityId),
    [pathname, search, pageDomState.entityId],
  );
  const locationModuleKey = location?.moduleKey ?? null;
  const locationProjectId = location?.projectId ?? null;
  const queryEntityId =
    location && isWorkspaceScopedModule(location.moduleKey) ? location.entityId : null;
  const scope = useMemo(
    () =>
      locationModuleKey
        ? { moduleKey: locationModuleKey, projectId: locationProjectId, entityId: queryEntityId }
        : null,
    [locationModuleKey, locationProjectId, queryEntityId],
  );
  const scopeKey = useMemo(() => (scope ? locationScopeKey(scope) : null), [scope]);
  const scopeKeyRef = useRef(scopeKey);
  const pathnameRef = useRef(pathname);
  useEffect(() => {
    scopeKeyRef.current = scopeKey;
    pathnameRef.current = pathname;
  }, [scopeKey, pathname]);

  const currentPageEndpoint = useMemo<EndpointWithLabel | null>(
    () =>
      location
        ? {
            ...location,
            label: pageDomState.fallbackLabel,
          }
        : null,
    [location, pageDomState.fallbackLabel],
  );

  const syncDomTracking = useCallback(() => {
    const root = containerRef.current;
    if (!root) return;
    const domPage = readPageEntityFromDom(root);
    const fallbackLabel = resolveFallbackPageLabel(root, domPage.label);
    setPageDomState((prev) =>
      prev.entityId === domPage.entityId &&
      prev.label === domPage.label &&
      prev.fallbackLabel === fallbackLabel
        ? prev
        : { entityId: domPage.entityId, label: domPage.label, fallbackLabel },
    );
    const nextSlots = new Set<string>();
    const slotEls = root.querySelectorAll<HTMLElement>("[data-cl-slot-key]");
    for (const el of slotEls) {
      const k = normalizeAnchorKey(el.dataset.clSlotKey);
      if (!k) continue;
      const entityRaw = el.dataset.clEntityId;
      const subRaw = el.dataset.clSubEntityId;
      const entityId = entityRaw ? Number(entityRaw) : domPage.entityId;
      const subEntityId = subRaw ? Number(subRaw) : null;
      nextSlots.add(
        mountedSlotKey(
          Number.isInteger(entityId) ? entityId : null,
          Number.isInteger(subEntityId) ? subEntityId : null,
          k,
        ),
      );
    }
    setMountedAnchorKeys((prev) => {
      if (prev.size === nextSlots.size && [...prev].every((k) => nextSlots.has(k))) return prev;
      return nextSlots;
    });
  }, [containerRef]);

  useEffect(() => {
    const id = window.setTimeout(syncDomTracking, 0);
    const root = containerRef.current;
    if (!root || typeof MutationObserver === "undefined") {
      return () => window.clearTimeout(id);
    }
    let rafId: number | null = null;
    const scheduleSync = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        syncDomTracking();
      });
    };
    const observer = new MutationObserver((records) => {
      for (const rec of records) {
        if (mutationAffectsCrossLinks(rec)) {
          scheduleSync();
          return;
        }
      }
    });
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
      attributeFilter: ATTRIBUTE_FILTER,
    });
    return () => {
      window.clearTimeout(id);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [containerRef, pathname, search, syncDomTracking]);

  const loadSeqRef = useRef(0);
  const loadLocationStickies = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    const atScope = scopeKeyRef.current;
    if (!scope) {
      setLinks(() => []);
      setNotes([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await readLocationStickies(scope);
      if (!mountedRef.current || seq !== loadSeqRef.current || scopeKeyRef.current !== atScope) {
        return;
      }
      if (res) {
        setLinks((all) => {
          const inFlight = new Map(all.map((l) => [l.crossLinkId, l]));
          return linkSaves
            .current(res.links)
            .map((fresh) =>
              linkSaves.saving(fresh) ? (inFlight.get(fresh.crossLinkId) ?? fresh) : fresh,
            );
        });
        setNotes((all) => {
          const inFlight = new Map(all.map((n) => [n.pageNoteId, n]));
          return noteSaves
            .current(res.notes)
            .map((fresh) =>
              noteSaves.saving(fresh) ? (inFlight.get(fresh.pageNoteId) ?? fresh) : fresh,
            );
        });
      }
    } finally {
      if (mountedRef.current && seq === loadSeqRef.current) setLoading(false);
    }
  }, [scope, setLinks, linkSaves, noteSaves]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      const alreadyHere = preloadedScope.current !== null && preloadedScope.current === scopeKey;
      if (alreadyHere) {
        preloadedScope.current = null;
        prevScopeRef.current = scopeKey;
        return;
      }
      // If a workspace page's DOM entityId mounts on the same preloaded scope prefix, preserve
      // current stickies while refreshing rather than flashing empty.
      const sameModulePrefix =
        prevScopeRef.current !== null &&
        scopeKey !== null &&
        prevScopeRef.current.split(":")[0] === scopeKey.split(":")[0];
      preloadedScope.current = null;
      prevScopeRef.current = scopeKey;
      if (!sameModulePrefix) {
        setLinks(() => []);
        setNotes([]);
      }
      await loadLocationStickies();
    });
    return () => {
      active = false;
    };
  }, [scopeKey, loadLocationStickies, setLinks]);

  useEffect(
    () =>
      onOtherWindowSaved((event) => {
        if (event.source === "autosave") return;
        void loadLocationStickies();
      }),
    [loadLocationStickies],
  );

  return {
    location,
    fallbackLabel: pageDomState.fallbackLabel,
    currentPageEndpoint,
    mountedAnchorKeys,
    links,
    setLinks,
    shownLinks,
    notes,
    setNotes,
    loading,
    loadLocationStickies,
    linkSaves,
    noteSaves,
    mountedRef,
    scopeKeyRef,
    pathnameRef,
  };
}
