"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { createPortal } from "react-dom";
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ContextMenu } from "@/components/ui/context-menu";
import { MenuButton } from "@/components/ui/menu";
import { useToast } from "@/components/ui/toast";
import { notifySaved, onOtherWindowSaved } from "@/lib/cross-window";
import { messages } from "@/lib/messages";
import { DEFAULT_STICKY_COLOR, stickyPlaceAt, type StickyColor } from "@/lib/sticky/palette";
import {
  createCrossLinkAction,
  createPageNoteAction,
  deleteCrossLinkAction,
  deletePageNoteAction,
  getCrossLinkAction,
  getPageNoteAction,
  updateCrossLinkAction,
  updatePageNoteAction,
} from "../actions";
import type { CrossLinkItem, EndpointWithLabel } from "../schemas/cross-link";
import {
  MAX_LINK_NOTE_LEN,
  isSameEndpoint,
  isWorkspaceScopedModule,
  locationScopeKey,
  normalizeAnchorKey,
  parseLocationFromHref,
} from "../schemas/location";
import type { PageNoteItem } from "../schemas/page-note";
import type { StickyPreload } from "../schemas/sticky-preload";
import {
  clearElectronContextMenuHint,
  hasNonEmptySelection,
  isEditableElement,
  readPageEntityFromDom,
  resolveEndpointFromTarget,
  resolveFallbackPageLabel,
  writeElectronContextMenuHint,
} from "./anchor-capture";
import { ArrivalReturn } from "./arrival-return";
import {
  crossLinkKey,
  crossLinkPlace,
  endHome,
  freeSpot,
  offsetFromWords,
  placeByWords,
  type ScreenNow,
} from "./board-stickies";
import {
  CrossLinkMenuContext,
  crossLinkMenuEntries,
  type PassagePages,
} from "./context-menu-bridge";
import { CrossLinkDialog } from "./cross-link-dialog";
import { LinkNoteFooter } from "./link-note";
import {
  CROSS_LINK_FOLLOWED,
  consumeCrossLinkArrival,
  consumeCrossLinkReturnHop,
  type CrossLinkArrival,
} from "./link-travel";
import {
  clearPendingCrossLink,
  readPendingCrossLink,
  setPendingCrossLink,
  subscribePendingCrossLink,
  type PendingCrossLinkSource,
} from "./pending-link-storage";
import { PendingPortalDock } from "./pending-portal-dock";
import {
  RecordSaves,
  changedElsewhere,
  changedFields,
  linkFrom,
  linkWordsDiffer,
} from "./record-saves";
import { StickyBoard, type BoardSticky } from "./sticky-board";
import { selectedPassage, showPassage, wordFinder } from "./passage-dom";
import { frameCorner, useWordPlaces, type PlacedEnd } from "./use-word-places";

type DesktopContextBridge = {
  onAddPageNote?: (listener: () => void) => () => void;
  onAddCrossLink?: (listener: () => void) => () => void;
  onCompleteCrossLink?: (listener: () => void) => () => void;
};

type DesktopWindow = Window & { desktop?: DesktopContextBridge };

function hasDesktopBridge(): boolean {
  return typeof window !== "undefined" && Boolean((window as DesktopWindow).desktop);
}

/** The key the board gives the note being written but not yet saved. */
const DRAFT_KEY = "draft";

/**
 * The frame every sticky's place is measured from: the sheet a screen scrolls inside itself, as a
 * note's page is, or else the page's own area. It is read from the page when a sticky is put down
 * rather than held in a ref, so the gesture that opens a menu and the drawing of that menu never
 * disagree about where the page is.
 */
function stickySheet(root: ParentNode): HTMLElement | null {
  return root.querySelector<HTMLElement>("[data-sticky-sheet]");
}

function stickyAreaRect(): DOMRect | null {
  if (typeof document === "undefined") return null;
  const frame = stickySheet(document) ?? document.querySelector("[data-sticky-area]");
  return frame?.getBoundingClientRect() ?? null;
}

/** The right-clicked place, narrowed to the selected words when some are selected there. */
function withSelectedPassage(
  endpoint: EndpointWithLabel | null,
  root: Element | null,
): EndpointWithLabel | null {
  if (!endpoint) return null;
  const passage = selectedPassage(root);
  return passage ? { ...endpoint, passage } : endpoint;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** How long a link's arrival keeps looking for its passage while the page draws itself. */
const PASSAGE_TRIES = 16;
const PASSAGE_TRY_MS = 250;
const PASSAGE_SHOWN_MS = 8000;
const ATTENTION_MS = 3600;

/** Only the person who wrote a note can change it, so a conflict is their own other window. */
function saveTrouble(error: { code: string; message: string }): string {
  if (error.code === "CONFLICT") return messages.crossLinks.changedElsewhereToast;
  return error.message || messages.crossLinks.saveFailedToast;
}

/** The sheet a record is open in, drawn over the page's own area. */
const RECORD_SHEET = "[data-sheet]";

/** A sticky, and the part of the screen it is drawn in. */
type PlacedSticky = BoardSticky & { frame: Element | null };

type DraftNote = {
  endpoint: EndpointWithLabel;
  color: StickyColor;
  x: number;
  y: number;
  body?: string;
};

function anchorKeysIn(root: Element, attribute: string): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const el of root.querySelectorAll(`[${attribute}]`)) {
    const key = normalizeAnchorKey(el.getAttribute(attribute));
    if (key) keys.add(key);
  }
  return keys;
}

function sameKeys(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size === b.size && [...a].every((key) => b.has(key));
}

type LinkChange = {
  linkTitle?: string;
  noteText?: string | null;
  color?: StickyColor;
  place?: { x: number; y: number };
  /** The same move told from the end of the link's words, when they are on the page. */
  fromWords?: { x: number; y: number };
  hidden?: boolean;
};

type LinkDialogState =
  | {
      mode: "create";
      endA: PendingCrossLinkSource;
      endB: EndpointWithLabel;
      placeB: { x: number; y: number };
    }
  | { mode: "edit"; link: CrossLinkItem }
  | null;

type DeleteConfirmState = { kind: "link"; link: CrossLinkItem } | null;

/**
 * Reads the screen's stickies over plain HTTP, not as a Server Action. A browser sends Server
 * Actions one at a time, so this read queued ahead of the user's own saves and could leave one
 * never sent. The page itself arrives with the stickies it opened on; this is for the screens it
 * moves to afterwards, and for a save made in another window.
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

function SearchStringReporter({ onChange }: { onChange: (value: string) => void }) {
  const searchParams = useSearchParams();
  const search = searchParams.toString();

  useLayoutEffect(() => {
    onChange(search);
  }, [onChange, search]);

  return null;
}

function CrossLinkContextHostInner({
  currentUserId,
  pageSearch,
  stickies,
  children,
}: {
  currentUserId: number | null;
  pageSearch: string;
  stickies: StickyPreload | null;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [search, setSearch] = useState(pageSearch);
  const { toast } = useToast();

  const containerRef = useRef<HTMLDivElement>(null);
  const lastCaptureRef = useRef<{
    endpoint: EndpointWithLabel | null;
    point: { x: number; y: number } | null;
    atMs: number;
  }>({ endpoint: null, point: null, atMs: 0 });

  const [pageDomState, setPageDomState] = useState<{
    entityId: number | null;
    label: string | null;
    fallbackLabel: string;
  }>({ entityId: null, label: null, fallbackLabel: "Current page" });
  /** Where the stickies are drawn, and the sheet alone when the screen has one. */
  const [frame, setFrame] = useState<{ area: Element; sheet: HTMLElement | null } | null>(null);
  const [recordSheet, setRecordSheet] = useState<Element | null>(null);
  const [passagePages, showPassagePages] = useState<PassagePages | null>(null);
  const passagePagesNow = useRef<PassagePages | null>(null);
  const setPassagePages = useCallback((pages: PassagePages | null) => {
    passagePagesNow.current = pages;
    showPassagePages(pages);
  }, []);
  const [mountedAnchorKeys, setMountedAnchorKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [shapeAnchorKeys, setShapeAnchorKeys] = useState<ReadonlySet<string>>(() => new Set());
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
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [pendingSource, setPendingSource] = useState<PendingCrossLinkSource | null>(null);
  const [webMenu, setWebMenu] = useState<{
    at: { x: number; y: number };
    endpoint: EndpointWithLabel;
    /** The open dialog it was asked for in: a modal one leaves only itself usable. */
    container: HTMLElement | null;
  } | null>(null);
  const [draft, setDraft] = useState<DraftNote | null>(null);
  const [linkDialog, setLinkDialog] = useState<LinkDialogState>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<DeleteConfirmState>(null);
  const [mutationPending, setMutationPending] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [arrivalReturn, setArrivalReturn] = useState<{
    returnHref: string;
    returnLabel: string;
  } | null>(null);
  /** The link just followed here: its passage is found and its note opened (ADR-0074 §3.6). */
  const [arrived, setArrived] = useState<CrossLinkArrival | null>(null);
  /** Hidden notes opened for this visit only, as a followed link's note is. */
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(() => new Set());
  const [attentionKey, setAttentionKey] = useState<string | null>(null);

  const location = useMemo(
    () => parseLocationFromHref(pathname, search, pageDomState.entityId),
    [pathname, search, pageDomState.entityId],
  );
  const queryEntityId =
    location && isWorkspaceScopedModule(location.moduleKey) ? location.entityId : null;
  const openRecordId = location?.entityId ?? null;
  const screenNow = useMemo<ScreenNow>(
    () => ({ mountedAnchorKeys, shapeAnchorKeys, openRecordId }),
    [mountedAnchorKeys, shapeAnchorKeys, openRecordId],
  );
  // Told apart by value: a filter or an opened record changes the address, not the screen, and the
  // stickies on it stay where they are.
  const scopeModule = location?.moduleKey ?? null;
  const scopeProject = location?.projectId ?? null;
  const scope = useMemo(
    () =>
      scopeModule
        ? { moduleKey: scopeModule, projectId: scopeProject, entityId: queryEntityId }
        : null,
    [scopeModule, scopeProject, queryEntityId],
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
    const sheet = stickySheet(root);
    const area = sheet ?? root.querySelector("[data-sticky-area]");
    setFrame((prev) =>
      prev?.area === area && prev?.sheet === sheet ? prev : area && { area, sheet },
    );
    const slots = anchorKeysIn(root, "data-cl-slot-key");
    setMountedAnchorKeys((prev) => (sameKeys(prev, slots) ? prev : slots));
    const shapes = anchorKeysIn(root, "data-cl-place");
    setShapeAnchorKeys((prev) => (sameKeys(prev, shapes) ? prev : shapes));
  }, []);

  useEffect(() => {
    const id = window.setTimeout(syncDomTracking, 0);
    const root = containerRef.current;
    if (!root || typeof MutationObserver === "undefined") {
      return () => window.clearTimeout(id);
    }
    const observer = new MutationObserver(() => syncDomTracking());
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        "data-cl-slot-key",
        "data-cl-place",
        "data-cl-page-entity",
        "data-cl-page-label",
      ],
    });
    return () => {
      window.clearTimeout(id);
      observer.disconnect();
    };
  }, [pathname, search, syncDomTracking]);

  useEffect(() => {
    const look = () => setRecordSheet(document.querySelector(RECORD_SHEET));
    const observer = new MutationObserver(look);
    observer.observe(document.body, { childList: true });
    const id = window.setTimeout(look, 0);
    return () => {
      window.clearTimeout(id);
      observer.disconnect();
    };
  }, []);

  // Sync pending cross-link dock across windows + sessionStorage cleanly via async task.
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) setPendingSource(readPendingCrossLink());
    });
    const stop = subscribePendingCrossLink((next) => {
      if (active) setPendingSource(next);
    });
    return () => {
      active = false;
      stop();
    };
  }, []);

  const loadSeqRef = useRef(0);
  const loadLocationStickies = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    const atScope = scopeKeyRef.current;
    if (!scope) {
      setLinks(() => []);
      setNotes([]);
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
          const inFlight = new Map(all.map((l) => [crossLinkKey(l), l]));
          return linkSaves
            .current(res.links)
            .map((fresh) =>
              linkSaves.saving(fresh) ? (inFlight.get(crossLinkKey(fresh)) ?? fresh) : fresh,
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

  const prevScopeRef = useRef<string | null>(stickies?.scopeKey ?? null);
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

  useEffect(() => onOtherWindowSaved(() => void loadLocationStickies()), [loadLocationStickies]);

  const noteTrouble = useCallback(
    async (error: { code: string; message: string }) => {
      toast({ variant: "error", title: saveTrouble(error) });
      await loadLocationStickies();
    },
    [toast, loadLocationStickies],
  );

  /** One save for every change to a note: its words, its colour and where it was put. */
  const savePageNote = useCallback(
    async (
      note: PageNoteItem,
      change: Partial<Pick<PageNoteItem, "body" | "color" | "posX" | "posY" | "isHidden">>,
    ) => {
      if (noteSaves.removedRecord(note)) return;
      const atScope = scopeKeyRef.current;
      setNotes((all) =>
        all.map((n) => (n.pageNoteId === note.pageNoteId ? { ...n, ...change } : n)),
      );
      try {
        const res = await noteSaves.change(note, {
          send: (base) =>
            updatePageNoteAction({
              pageNoteId: note.pageNoteId,
              body: change.body ?? base.body,
              color: change.color ?? base.color,
              posX: change.posX ?? base.posX,
              posY: change.posY ?? base.posY,
              isHidden: change.isHidden,
              rowVer: base.rowVer,
            }),
          reread: () => getPageNoteAction({ pageNoteId: note.pageNoteId }),
          clashes: (base, fresh) => changedElsewhere(base, fresh, change),
        });
        if (!mountedRef.current || scopeKeyRef.current !== atScope) return;
        if (!res.ok) {
          await noteTrouble(res.error);
          return;
        }
        if (!noteSaves.saving(note)) {
          setNotes((all) => noteSaves.current(all));
        }
        notifySaved();
      } catch {
        if (!mountedRef.current || scopeKeyRef.current !== atScope) return;
        await noteTrouble({ code: "INTERNAL", message: messages.errors.INTERNAL });
      }
    },
    [noteTrouble, noteSaves],
  );

  const removePageNote = useCallback(
    async (note: PageNoteItem) => {
      if (noteSaves.removedRecord(note)) return;
      const atScope = scopeKeyRef.current;
      setNotes((all) => all.filter((n) => n.pageNoteId !== note.pageNoteId));
      try {
        const res = await noteSaves.remove(note, {
          send: (base) =>
            deletePageNoteAction({ pageNoteId: note.pageNoteId, rowVer: base.rowVer }),
          reread: () => getPageNoteAction({ pageNoteId: note.pageNoteId }),
          clashes: (base, fresh) => base.body !== fresh.body,
        });
        if (!mountedRef.current || scopeKeyRef.current !== atScope) return;
        if (!res.ok) {
          await noteTrouble(res.error);
          return;
        }
        notifySaved();
      } catch {
        if (!mountedRef.current || scopeKeyRef.current !== atScope) return;
        await noteTrouble({ code: "INTERNAL", message: messages.errors.INTERNAL });
      }
    },
    [noteTrouble, noteSaves],
  );

  /** A new note is only written down once it says something; an empty one simply goes. */
  const keepDraft = useCallback(
    async (text: string) => {
      const pending = draft;
      setDraft(null);
      if (!pending || !text) return;
      const atScope = scopeKeyRef.current;
      const atPathname = pathnameRef.current;
      try {
        const res = await createPageNoteAction({
          ...pending.endpoint,
          anchorLabel: pending.endpoint.label,
          body: text,
          color: pending.color,
          posX: pending.x,
          posY: pending.y,
        });
        if (
          !mountedRef.current ||
          pathnameRef.current !== atPathname ||
          scopeKeyRef.current !== atScope
        ) {
          return;
        }
        if (!res.ok) {
          setDraft({ ...pending, body: text });
          await noteTrouble(res.error);
          return;
        }
        const saved = res.data;
        setNotes((all) => [...all, saved]);
        notifySaved();
      } catch {
        if (
          !mountedRef.current ||
          pathnameRef.current !== atPathname ||
          scopeKeyRef.current !== atScope
        ) {
          return;
        }
        setDraft({ ...pending, body: text });
        await noteTrouble({ code: "INTERNAL", message: messages.errors.INTERNAL });
      }
    },
    [draft, noteTrouble],
  );

  // Arrival return-link banner + scroll & focus highlight for #cl-... hashes.
  useEffect(() => {
    let active = true;
    const arrive = () =>
      void Promise.resolve().then(() => {
        if (!active) return;
        setArrivalReturn(consumeCrossLinkReturnHop(pathname));
        const followed = consumeCrossLinkArrival(pathname);
        if (followed) setArrived(followed);
      });
    arrive();
    window.addEventListener(CROSS_LINK_FOLLOWED, arrive);
    return () => {
      active = false;
      window.removeEventListener(CROSS_LINK_FOLLOWED, arrive);
    };
  }, [pathname, search]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const hash = window.location.hash;
    if (!hash.startsWith("#cl-")) return;
    const anchorKey = normalizeAnchorKey(hash.slice(4));
    if (!anchorKey) return;
    const root = containerRef.current;
    if (!root) return;

    const target =
      document.getElementById(`cl-${anchorKey}`) ??
      root.querySelector<HTMLElement>(`[data-cl-anchor-key="${CSS.escape(anchorKey)}"]`) ??
      root.querySelector<HTMLElement>(`[data-cl-slot-key="${CSS.escape(anchorKey)}"]`) ??
      root.querySelector<HTMLElement>(`[data-wbs-box][data-cl-place="${CSS.escape(anchorKey)}"]`);
    if (!target) return;

    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });
    target.setAttribute("data-cl-highlighted", "true");
    const timer = window.setTimeout(() => {
      target.removeAttribute("data-cl-highlighted");
    }, 3600);
    return () => window.clearTimeout(timer);
  }, [pathname, search, links.length]);

  // A followed link lands on its passage and opens its note, hidden or not, for this visit. The
  // marks and timers it leaves belong to the visit, so they go when the page does.
  const arrivalWork = useRef<{ timers: number[]; unmark: () => void }>({
    timers: [],
    unmark: () => undefined,
  });
  useEffect(() => {
    const work = arrivalWork.current;
    return () => {
      for (const timer of work.timers) window.clearTimeout(timer);
      work.timers = [];
      work.unmark();
      work.unmark = () => undefined;
    };
  }, [pathname]);

  useEffect(() => {
    if (arrived === null) return;
    const link = links.find(
      (one) => one.crossLinkId === arrived.crossLinkId && one.side === arrived.side,
    );
    if (!link) return;
    const key = crossLinkKey(link);
    const work = arrivalWork.current;
    const later = (run: () => void, ms: number) => work.timers.push(window.setTimeout(run, ms));
    let tries = 0;
    let turned = false;
    const look = () => {
      const passage = link.here.passage;
      if (!passage) return;
      const pages = passagePagesNow.current;
      if (!turned && pages?.elsewhere(passage)) {
        turned = true;
        pages.open(passage);
        later(look, PASSAGE_TRY_MS);
        return;
      }
      const find = containerRef.current && wordFinder(containerRef.current);
      const words = find?.({ passage, anchorKey: link.here.anchorKey }) ?? find?.({ passage });
      if (words) {
        work.unmark();
        work.unmark = showPassage(words.range, prefersReducedMotion());
        later(() => work.unmark(), PASSAGE_SHOWN_MS);
        return;
      }
      if (++tries < PASSAGE_TRIES) later(look, PASSAGE_TRY_MS);
    };
    void Promise.resolve().then(() => {
      setArrived(null);
      setRevealed((open) => new Set(open).add(key));
      setAttentionKey(key);
      later(() => setAttentionKey(null), ATTENTION_MS);
      look();
    });
  }, [arrived, links]);

  /**
   * Where a new sticky goes: the spot the menu was opened at, read against the page's own area,
   * so it stays where it was put. A menu opened from the keyboard names no spot, and then the
   * next free seat is used.
   */
  const placeForNew = useCallback(
    (at: { x: number; y: number } | null, seat: number) =>
      stickyPlaceAt(at, stickyAreaRect(), seat),
    [],
  );

  /** A link's end made in a record's open sheet is placed in that sheet, where it will be drawn. */
  const placeForNewLink = useCallback(
    (end: EndpointWithLabel, at: { x: number; y: number } | null) => {
      const inSheet = recordSheet !== null && endHome(end, screenNow)?.at === "record";
      return stickyPlaceAt(
        at,
        inSheet ? frameCorner(recordSheet) : stickyAreaRect(),
        notes.length + links.length,
      );
    },
    [recordSheet, screenNow, notes.length, links.length],
  );

  const openAddPageNote = useCallback(
    (explicit?: EndpointWithLabel | null, at?: { x: number; y: number } | null) => {
      const ep = explicit ?? currentPageEndpoint;
      if (!ep) return;
      const place = placeForNew(at ?? null, notes.length);
      setDraft({ endpoint: ep, color: DEFAULT_STICKY_COLOR, x: place.x, y: place.y });
    },
    [currentPageEndpoint, notes.length, placeForNew],
  );

  const startCrossLink = useCallback(
    (explicit?: EndpointWithLabel | null, at?: { x: number; y: number } | null) => {
      const ep = explicit ?? currentPageEndpoint;
      if (!ep) return;
      const saved = setPendingCrossLink(ep, placeForNewLink(ep, at ?? null));
      setPendingSource(saved);
    },
    [currentPageEndpoint, placeForNewLink],
  );

  const completeCrossLink = useCallback(
    (explicit?: EndpointWithLabel | null, at?: { x: number; y: number } | null) => {
      const source = readPendingCrossLink() ?? pendingSource;
      const target = explicit ?? currentPageEndpoint;
      if (!source) {
        toast({ variant: "info", title: messages.crossLinks.pendingExpired });
        return;
      }
      if (!target) return;
      if (isSameEndpoint(source, target)) {
        toast({ variant: "warning", title: messages.crossLinks.selfLinkError });
        return;
      }
      setDialogError(null);
      setLinkDialog({
        mode: "create",
        endA: source,
        endB: target,
        placeB: placeForNewLink(target, at ?? null),
      });
    },
    [pendingSource, currentPageEndpoint, toast, placeForNewLink],
  );

  const cancelPendingCrossLink = useCallback(() => {
    clearPendingCrossLink();
    setPendingSource(null);
  }, []);

  // Keep dataset.pmContextMenu up to date for Electron's native menu handler.
  useEffect(() => {
    writeElectronContextMenuHint({
      location,
      endpoint: currentPageEndpoint,
      pending: pendingSource,
    });
    return () => clearElectronContextMenuHint();
  }, [location, currentPageEndpoint, pendingSource]);

  // Electron IPC listeners from context menu.
  useEffect(() => {
    const bridge = typeof window !== "undefined" ? (window as DesktopWindow).desktop : undefined;
    if (!bridge) return;
    const recent = () => {
      const c = lastCaptureRef.current;
      return Date.now() - c.atMs < 30_000 ? c : { endpoint: null, point: null };
    };
    const stops = [
      bridge.onAddPageNote?.(() => openAddPageNote(recent().endpoint, recent().point)),
      bridge.onAddCrossLink?.(() => startCrossLink(recent().endpoint, recent().point)),
      bridge.onCompleteCrossLink?.(() => completeCrossLink(recent().endpoint, recent().point)),
    ];
    return () => {
      for (const stop of stops) stop?.();
    };
  }, [openAddPageNote, startCrossLink, completeCrossLink]);

  function handleContextMenuCapture(event: React.MouseEvent<HTMLDivElement>) {
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest("nav, header")) {
      lastCaptureRef.current = { endpoint: null, point: null, atMs: Date.now() };
      clearElectronContextMenuHint();
      return;
    }
    const endpoint = withSelectedPassage(
      resolveEndpointFromTarget(event.target, pathname, search, containerRef.current),
      containerRef.current,
    );
    lastCaptureRef.current = {
      endpoint,
      point: { x: event.clientX, y: event.clientY },
      atMs: Date.now(),
    };
    writeElectronContextMenuHint({
      location,
      endpoint,
      pending: readPendingCrossLink() ?? pendingSource,
    });
  }

  function handleContextMenuBubble(event: React.MouseEvent<HTMLDivElement>) {
    if (hasDesktopBridge()) return;
    if (event.defaultPrevented || event.shiftKey) return;
    const el = event.target instanceof Element ? event.target : null;
    if (el?.closest("nav, header")) return;
    // Selected words, even in a field being written, can be linked to (ADR-0074 §3.6).
    const endpoint = withSelectedPassage(
      resolveEndpointFromTarget(event.target, pathname, search, containerRef.current),
      containerRef.current,
    );
    if (!endpoint?.passage) {
      if (isEditableElement(event.target) || hasNonEmptySelection()) return;
      if (el?.closest("a[href]")) return;
    }
    if (!endpoint) return;
    event.preventDefault();
    setWebMenu({
      at: { x: event.clientX, y: event.clientY },
      endpoint,
      container: el?.closest<HTMLElement>("[role='dialog']") ?? null,
    });
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (hasDesktopBridge()) return;
    const isMenuKey = event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");
    if (!isMenuKey || event.defaultPrevented) return;
    if (isEditableElement(event.target)) return;
    const targetEl =
      document.activeElement instanceof Element ? document.activeElement : containerRef.current;
    if (targetEl?.closest("nav, header")) return;
    const endpoint = withSelectedPassage(
      resolveEndpointFromTarget(targetEl, pathname, search, containerRef.current),
      containerRef.current,
    );
    if (!endpoint) return;
    event.preventDefault();
    const rect = targetEl?.getBoundingClientRect();
    const at = rect
      ? { x: Math.round(rect.left + Math.min(48, rect.width / 2)), y: Math.round(rect.bottom) }
      : { x: 48, y: 96 };
    lastCaptureRef.current = { endpoint, point: at, atMs: Date.now() };
    setWebMenu({
      at,
      endpoint,
      container: targetEl?.closest<HTMLElement>("[role='dialog']") ?? null,
    });
  }

  const sendLinkChange = useCallback(
    (link: CrossLinkItem, change: LinkChange) => {
      const { place, fromWords, hidden, ...words } = change;
      return linkSaves.change(link, {
        send: (base) =>
          updateCrossLinkAction({
            crossLinkId: link.crossLinkId,
            linkTitle: words.linkTitle ?? base.linkTitle,
            noteText: words.noteText === undefined ? base.noteText : words.noteText,
            color: words.color ?? base.color,
            side: link.side,
            posX: place?.x,
            posY: place?.y,
            fromWords,
            hidden,
            rowVer: base.rowVer,
          }),
        reread: () => getCrossLinkAction({ crossLinkId: link.crossLinkId }),
        clashes: (base, fresh) => changedElsewhere(base, fresh, words),
      });
    },
    [linkSaves],
  );

  async function handleCrossLinkSubmit(data: {
    linkTitle: string;
    noteText: string | null;
    color: StickyColor;
  }) {
    if (!linkDialog) return;
    setMutationPending(true);
    setDialogError(null);
    try {
      const res =
        linkDialog.mode === "create"
          ? await createCrossLinkAction({
              endA: linkDialog.endA,
              endB: {
                ...linkDialog.endB,
                posX: linkDialog.placeB.x,
                posY: linkDialog.placeB.y,
              },
              linkTitle: data.linkTitle,
              noteText: data.noteText,
              color: data.color,
            })
          : await sendLinkChange(linkDialog.link, changedFields(linkDialog.link, data));
      if (!res.ok) {
        setDialogError(saveTrouble(res.error));
        if (res.error.code === "CONFLICT") await loadLocationStickies();
        return;
      }
      if (linkDialog.mode === "create") {
        clearPendingCrossLink();
        setPendingSource(null);
      }
      setLinkDialog(null);
      notifySaved();
      toast({ variant: "success", title: messages.crossLinks.savedLinkToast });
      await loadLocationStickies();
    } finally {
      setMutationPending(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteConfirm) return;
    setMutationPending(true);
    try {
      const { link } = deleteConfirm;
      const res = await linkSaves.remove(link, {
        send: (base) =>
          deleteCrossLinkAction({ crossLinkId: link.crossLinkId, rowVer: base.rowVer }),
        reread: () => getCrossLinkAction({ crossLinkId: link.crossLinkId }),
        clashes: linkWordsDiffer,
      });
      if (!res.ok) {
        toast({ variant: "error", title: saveTrouble(res.error) });
        if (res.error.code === "CONFLICT") {
          setDeleteConfirm(null);
          setLinkDialog(null);
        }
        await loadLocationStickies();
        return;
      }
      setDeleteConfirm(null);
      setLinkDialog(null);
      notifySaved();
      toast({ variant: "success", title: messages.crossLinks.deletedLinkToast });
      await loadLocationStickies();
    } finally {
      setMutationPending(false);
    }
  }

  /** One save for every change to a link's note: its words, its colour and where it was put. */
  const saveCrossLink = useCallback(
    async (link: CrossLinkItem, change: LinkChange) => {
      if (linkSaves.removedRecord(link)) return;
      const atScope = scopeKeyRef.current;
      setLinks((all) =>
        all.map((one) =>
          one.crossLinkId === link.crossLinkId
            ? {
                ...one,
                ...(change.linkTitle !== undefined ? { linkTitle: change.linkTitle } : {}),
                ...(change.noteText !== undefined ? { noteText: change.noteText } : {}),
                ...(change.color !== undefined ? { color: change.color } : {}),
                here:
                  one.side === link.side
                    ? {
                        ...one.here,
                        ...(change.hidden !== undefined ? { hidden: change.hidden } : {}),
                        ...(change.place ? { posX: change.place.x, posY: change.place.y } : {}),
                        fromWords: change.fromWords ?? one.here.fromWords,
                      }
                    : one.here,
              }
            : one,
        ),
      );
      try {
        const res = await sendLinkChange(link, change);
        if (!mountedRef.current || scopeKeyRef.current !== atScope) return;
        if (!res.ok) {
          toast({ variant: "error", title: saveTrouble(res.error) });
          await loadLocationStickies();
          return;
        }
        if (!linkSaves.saving(link)) setLinks((all) => linkSaves.current(all));
        notifySaved();
      } catch {
        if (!mountedRef.current || scopeKeyRef.current !== atScope) return;
        toast({ variant: "error", title: messages.errors.INTERNAL });
        await loadLocationStickies();
      }
    },
    [toast, loadLocationStickies, sendLinkChange, setLinks, linkSaves],
  );

  const openEditCrossLink = useCallback((link: CrossLinkItem) => {
    const shown = shownLinks.current.find((one) => one.crossLinkId === link.crossLinkId) ?? link;
    setDialogError(null);
    setLinkDialog({ mode: "edit", link: shown });
  }, []);

  const homes = useMemo(
    () => new Map(links.map((link) => [crossLinkKey(link), endHome(link.here, screenNow)])),
    [links, screenNow],
  );

  const placedEnds = useMemo<PlacedEnd[]>(
    () =>
      links.flatMap((link): PlacedEnd[] => {
        const { passage } = link.here;
        const key = crossLinkKey(link);
        const home = homes.get(key);
        if (!home) return [];
        if (passage)
          return passagePages?.elsewhere(passage)
            ? []
            : [{ key, passage, anchorKey: home.at === "row" ? home.anchorKey : null }];
        return home.at === "shape" ? [{ key, passage: null, anchorKey: home.anchorKey }] : [];
      }),
    [links, homes, passagePages],
  );
  const wordPlaces = useWordPlaces(frame?.area ?? null, placedEnds);

  /** A link is marked in its row unless it has words of its own there to sit beside. */
  const rowOfLink = useMemo(() => {
    const rows = new Map<string, string>();
    for (const link of links) {
      const key = crossLinkKey(link);
      const home = homes.get(key);
      if (home?.at !== "row") continue;
      if (!link.here.passage || wordPlaces.get(key) === null) rows.set(key, home.anchorKey);
    }
    return rows;
  }, [links, homes, wordPlaces]);

  const contextValue = useMemo(
    () => ({
      location,
      pageLabel: pageDomState.fallbackLabel,
      pendingSource,
      links,
      rowOfLink,
      notes,
      loading,
      currentUserId,
      openAddPageNote,
      startCrossLink,
      completeCrossLink,
      cancelPendingCrossLink,
      openEditCrossLink,
      openDeleteCrossLink: (link: CrossLinkItem) => setDeleteConfirm({ kind: "link", link }),
      changeCrossLink: (
        link: CrossLinkItem,
        change: { noteText?: string | null; color?: StickyColor },
      ) => void saveCrossLink(link, change),
      refresh: () => void loadLocationStickies(),
      setPassagePages,
    }),
    [
      setPassagePages,
      location,
      pageDomState.fallbackLabel,
      pendingSource,
      links,
      rowOfLink,
      notes,
      loading,
      currentUserId,
      openAddPageNote,
      startCrossLink,
      completeCrossLink,
      cancelPendingCrossLink,
      loadLocationStickies,
      saveCrossLink,
      openEditCrossLink,
    ],
  );

  /** Notes and links share one board: each is a sticky, left where its own end was put. */
  const boardStickies = useMemo<PlacedSticky[]>(() => {
    const placed: PlacedSticky[] = notes.map((note) => ({
      frame: null,
      key: String(note.pageNoteId),
      text: note.body,
      color: note.color,
      x: note.posX,
      y: note.posY,
      hidden: note.isHidden && !revealed.has(String(note.pageNoteId)),
      attention: attentionKey === String(note.pageNoteId),
    }));
    const followed = new Set(placedEnds.map((one) => one.key));
    links.forEach((link, seat) => {
      const key = crossLinkKey(link);
      const home = homes.get(key);
      if (!home || rowOfLink.has(key)) return;
      if (link.here.passage && !followed.has(key)) return;
      const words = followed.has(key) ? wordPlaces.get(key) : null;
      if (words === undefined || words === "away") return;
      const onShape = home.at === "shape" && !link.here.passage;
      if (onShape && !words) return;
      const wordsFrame = words && words.frame !== frame?.area ? words.frame : null;
      const drawnIn = words ? wordsFrame : home.at === "record" ? recordSheet : null;
      const place = words
        ? freeSpot(
            placeByWords(link, words),
            placed.filter((one) => one.frame === drawnIn),
          )
        : crossLinkPlace(link, notes.length + seat);
      placed.push({
        key,
        frame: drawnIn,
        text: link.noteText ?? "",
        color: link.color,
        ...place,
        fixed: onShape,
        maxLength: MAX_LINK_NOTE_LEN,
        placeholder: messages.crossLinks.linkNotePlaceholder,
        hidden: link.here.hidden && !revealed.has(key),
        attention: attentionKey === key,
        markLabel: link.linkTitle,
        heading: <span data-testid={`board-cross-link-${link.crossLinkId}`}>{link.linkTitle}</span>,
        footer: (
          <LinkNoteFooter
            link={link}
            testIdPrefix="board-cross-link"
            onEdit={() => openEditCrossLink(link)}
          />
        ),
      });
    });
    if (draft)
      placed.push({
        key: DRAFT_KEY,
        frame: null,
        text: draft.body ?? "",
        color: draft.color,
        x: draft.x,
        y: draft.y,
        unhideable: true,
      });
    return placed;
  }, [
    notes,
    links,
    homes,
    rowOfLink,
    placedEnds,
    wordPlaces,
    frame,
    recordSheet,
    draft,
    revealed,
    attentionKey,
    openEditCrossLink,
  ]);

  const noteForKey = useCallback(
    (key: string) => notes.find((note) => String(note.pageNoteId) === key) ?? null,
    [notes],
  );

  const linkForKey = useCallback(
    (key: string) => links.find((link) => crossLinkKey(link) === key) ?? null,
    [links],
  );

  const canCompleteInWebMenu =
    Boolean(webMenu) &&
    Boolean(pendingSource) &&
    Boolean(webMenu && pendingSource && !isSameEndpoint(pendingSource, webMenu.endpoint));

  const overPage = [...new Set(boardStickies.flatMap((one) => one.frame ?? []))];
  const boardIn = (drawnIn: Element | null) => (
    <StickyBoard
      notes={boardStickies.filter((one) => one.frame === drawnIn)}
      focusKey={draft ? DRAFT_KEY : null}
      onMove={(key, x, y) => {
        if (key === DRAFT_KEY) {
          setDraft((current) => (current ? { ...current, x, y } : current));
          return;
        }
        const link = linkForKey(key);
        if (link) {
          const words = wordPlaces.get(key);
          void saveCrossLink(link, {
            place: { x, y },
            ...(words && words !== "away" ? { fromWords: offsetFromWords({ x, y }, words) } : {}),
          });
          return;
        }
        const note = noteForKey(key);
        if (note) void savePageNote(note, { posX: x, posY: y });
      }}
      onColor={(key, color) => {
        if (key === DRAFT_KEY) {
          setDraft((current) => (current ? { ...current, color } : current));
          return;
        }
        const link = linkForKey(key);
        if (link) {
          void saveCrossLink(link, { color });
          return;
        }
        const note = noteForKey(key);
        if (note) void savePageNote(note, { color });
      }}
      onText={(key, text) => {
        if (key === DRAFT_KEY) {
          void keepDraft(text);
          return;
        }
        const link = linkForKey(key);
        if (link) {
          const written = text === "" ? null : text;
          if (written !== link.noteText) void saveCrossLink(link, { noteText: written });
          return;
        }
        const note = noteForKey(key);
        if (!note || text === note.body) return;
        if (!text) {
          void removePageNote(note);
          return;
        }
        void savePageNote(note, { body: text });
      }}
      onRemove={(key) => {
        if (key === DRAFT_KEY) {
          setDraft(null);
          return;
        }
        const link = linkForKey(key);
        if (link) {
          setDeleteConfirm({ kind: "link", link });
          return;
        }
        const note = noteForKey(key);
        if (note) void removePageNote(note);
      }}
      onHide={(key, hidden) => {
        setRevealed((open) => {
          if (!open.has(key)) return open;
          const next = new Set(open);
          next.delete(key);
          return next;
        });
        const link = linkForKey(key);
        if (link) {
          void saveCrossLink(link, { hidden });
          return;
        }
        const note = noteForKey(key);
        if (note && !noteSaves.removedRecord(note)) void savePageNote(note, { isHidden: hidden });
      }}
    />
  );

  return (
    <CrossLinkMenuContext.Provider value={contextValue}>
      <Suspense fallback={null}>
        <SearchStringReporter onChange={setSearch} />
      </Suspense>
      <div
        ref={containerRef}
        onContextMenuCapture={handleContextMenuCapture}
        onContextMenu={handleContextMenuBubble}
        onKeyDown={handleKeyDown}
        className="flex flex-1 flex-col"
      >
        <ArrivalReturn arrivalReturn={arrivalReturn} onDismiss={() => setArrivalReturn(null)} />
        <div data-sticky-area="" className="relative flex flex-1 flex-col">
          {children}
          {frame?.sheet ? createPortal(boardIn(null), frame.sheet) : boardIn(null)}
          {overPage.map((dialog) => createPortal(boardIn(dialog), dialog))}
        </div>
      </div>

      {webMenu ? (
        <ContextMenu
          at={webMenu.at}
          label={messages.crossLinks.sectionTitle}
          container={webMenu.container}
          onClose={() => setWebMenu(null)}
        >
          {crossLinkMenuEntries(
            {
              pendingSource,
              startCrossLink: (ep) => startCrossLink(ep, webMenu.at),
              completeCrossLink: (ep) => completeCrossLink(ep, webMenu.at),
              cancelPendingCrossLink,
              openAddPageNote: (ep) => openAddPageNote(ep, webMenu.at),
            },
            webMenu.endpoint,
            canCompleteInWebMenu,
            () => setWebMenu(null),
          ).map((entry) => (
            <MenuButton key={entry.id} testId={`cl-menu-${entry.slug}`} onClick={entry.run}>
              {entry.label}
            </MenuButton>
          ))}
        </ContextMenu>
      ) : null}

      <PendingPortalDock
        pendingSource={pendingSource}
        currentLocationEndpoint={currentPageEndpoint}
        onCompleteWithEndpoint={(target) => completeCrossLink(target)}
        onCancel={cancelPendingCrossLink}
      />

      <CrossLinkDialog
        open={Boolean(linkDialog)}
        mode={linkDialog?.mode === "edit" ? "edit" : "create"}
        fromLabel={
          linkDialog?.mode === "edit" ? linkDialog.link.endA.label : (linkDialog?.endA.label ?? "")
        }
        toLabel={
          linkDialog?.mode === "edit" ? linkDialog.link.endB.label : (linkDialog?.endB.label ?? "")
        }
        initialTitle={
          linkDialog?.mode === "edit"
            ? linkDialog.link.linkTitle
            : ((linkDialog?.endA.passage ?? linkDialog?.endB.passage)?.exact.slice(0, 120) ?? "")
        }
        initialNote={linkDialog?.mode === "edit" ? linkDialog.link.noteText : null}
        initialColor={linkDialog?.mode === "edit" ? linkDialog.link.color : "yellow"}
        pending={mutationPending}
        serverError={dialogError}
        onOpenChange={(open) => {
          if (!open) setLinkDialog(null);
        }}
        onSubmit={handleCrossLinkSubmit}
        onRequestDelete={
          linkDialog?.mode === "edit"
            ? () => setDeleteConfirm({ kind: "link", link: linkDialog.link })
            : undefined
        }
      />

      <ConfirmDialog
        open={Boolean(deleteConfirm)}
        onOpenChange={(open) => {
          if (!open) setDeleteConfirm(null);
        }}
        title={messages.crossLinks.confirmDeleteLinkTitle}
        body={
          deleteConfirm
            ? messages.crossLinks.confirmDeleteLinkBody(deleteConfirm.link.linkTitle)
            : ""
        }
        confirmLabel={messages.crossLinks.deleteAction}
        pending={mutationPending}
        onConfirm={() => void handleConfirmDelete()}
      />
    </CrossLinkMenuContext.Provider>
  );
}

export function CrossLinkContextHost({
  currentUserId,
  pageSearch = "",
  stickies = null,
  children,
}: {
  currentUserId: number | null;
  pageSearch?: string;
  stickies?: StickyPreload | null;
  children: ReactNode;
}) {
  return (
    <CrossLinkContextHostInner
      currentUserId={currentUserId}
      pageSearch={pageSearch}
      stickies={stickies}
    >
      {children}
    </CrossLinkContextHostInner>
  );
}
