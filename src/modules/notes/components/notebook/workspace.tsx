"use client";

import { editRowVer, sameText, type Followed } from "@/lib/edit-row-version";
import { useFollowedRowVer } from "@/lib/use-edit-row-version";
import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { registerSaveWork } from "@/components/shell/save-work";
import { buttonClass } from "@/components/ui/button-styles";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useUnsavedChangesGuard } from "@/components/ui/form/use-unsaved-changes-guard";
import { SharedToolbarScope } from "@/components/ui/rich-text/shared-toolbar";
import { useToast } from "@/components/ui/toast";
import type { ActionResult } from "@/lib/action";
import { notifySaved } from "@/lib/cross-window";
import {
  actions as actionsMessages,
  errors as errorsMessages,
  feedback as feedbackMessages,
} from "@/lib/messages/common";
import { markup as markupMessages } from "@/lib/messages/diagrams";
import { notes as notesMessages } from "@/lib/messages/notes";
import {
  createNoteAction,
  createNoteSectionAction,
  createNoteTabAction,
  createNotebookAction,
  deleteNotebookAction,
  updateNotebookAction,
  deleteNoteAction,
  deleteNoteSectionAction,
  deleteNoteTabAction,
  moveNoteTabAction,
  moveNoteToNotebookAction,
  reorderNoteSectionsAction,
  reorderNoteTabsAction,
  ungroupNoteSectionsAction,
  updateNoteAction,
  updateNoteSectionAction,
  updateNoteTabAction,
  purgeNotePicturesAction,
} from "../../actions";
import { noteHref, notesListHref } from "../../note-links";
import {
  firstPageWith,
  groupPages,
  pagesAsWords,
  spaceForNoteOnShelf,
  swapInOrder,
} from "../../notebook-model";
import {
  NOTE_PAGES_MAX,
  type NoteRow,
  type NoteSectionRow,
  type NoteTabRow,
} from "../../schemas/note";
import type { NotebookNote, NotebookWithNotes } from "../../schemas/notebook";
import type { PageComment } from "../../schemas/page-comment";
import {
  PAGE_SHEET_WIDTH,
  newBlockId,
  type PageImage,
  type PageNumberStyle,
  type StickyNote,
} from "../../schemas/page-layout";
import {
  SNAP_HARMONICS,
  clampWidth,
  countWords,
  equalizeBento,
  findImage,
  formatPageNumber,
  mapImage,
  newImage,
  newFlowBlock,
  newStickyNote,
  pairImages,
  readingMinutes,
  snapWidth,
  splitBento,
  swapBento,
  unpairBento,
  widthForAlign,
} from "../../notebook/page-model";
import { fillTemplate } from "../../notebook/placeholders";
import { draftFromPage } from "../../notebook/template-draft";
import type { PageTemplate } from "../../notebook/templates";
import { PageCanvasContext } from "@/components/ui/markup/page-canvas-context";
import { PageMarks } from "@/components/ui/markup/page-marks";
import { PAGE_COLUMN } from "@/lib/markup/page-marks";
import type { MarkupShape } from "@/lib/markup/schema";
import type { GalleryItem } from "@/lib/markup/shape-catalogue";
import { pictureFileName, uploadNoteImage } from "../../notebook/upload-image";
import { BlockList } from "./block-list";
import { PageCanvas, useRoomForMarks, type PageCanvasHandle } from "./page-canvas";
import { ImageDock } from "./image-dock";
const ImageEditor = dynamic(() => import("./image-editor").then((m) => m.ImageEditor), {
  ssr: false,
});
import type { PageBlockViews } from "./block-views";
import { FormatBar } from "./format-bar";
import {
  PageTemplates,
  type PageTemplateSetup,
  type TemplatesView,
} from "./page-templates/page-templates";
import { PrintPreview } from "./print-preview";
import { ReviewsDrawer, type NoteMetadataFields } from "./reviews-drawer";
import { StickyLayer } from "./sticky-layer";
import { WorkspaceHeader } from "./workspace-header";
import { usePageDraft } from "./use-page-layout";
import type { ResizeHandle } from "./image-frame";
import {
  useCrossLinkMenu,
  type PassagePages,
} from "@/modules/cross-links/components/context-menu-bridge";
import { pageOfPassage, type Passage } from "@/modules/cross-links/schemas/passage";
import { EditPresence } from "@/modules/edit-sessions/components/edit-presence";
import { useEditSession } from "@/modules/edit-sessions/components/use-edit-session";
import { EDIT_SESSION_ENTITIES } from "@/modules/edit-sessions/schemas/edit-session";

const M = notesMessages;

export interface NotebookWorkspaceProps {
  note: NoteRow;
  notebooks: NotebookWithNotes[];
  /** The notes on no shelf, so the switcher can reach every note the actor may open. */
  ungrouped: NotebookNote[];
  sections: NoteSectionRow[];
  tabs: NoteTabRow[];
  comments: PageComment[];
  /** Every saved block's words, rendered on the server: a read-only page and the print preview. */
  views: PageBlockViews;
  /** The person's page templates, with what the page knows to fill them in. */
  templates: PageTemplateSetup;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  isExternal?: boolean;
}

/**
 * The notebook workspace (ADR-0084): the notebook switcher and note title above, the note's
 * tabs, the formatting strip and the page switcher below them, and the page sheet itself, where
 * text and pictures share the space. Pictures are selected, resized along magnetic guides,
 * cropped, graded and paired; sticky notes float over the sheet; the reviews drawer holds the
 * comments raised on the page.
 */
const NO_MARKS: readonly MarkupShape[] = [];
/** Left behind by a freshly made note, so the note it opens lands with its title ready. */
const NAME_THE_PAGE = "notes:name-the-page";
/** Carried on the link that opens a new notebook's first note: the shelf waiting for its name. */
const NAME_NOTEBOOK = "name";

export function NotebookWorkspace({
  note,
  notebooks,
  ungrouped,
  sections,
  tabs,
  comments,
  views,
  templates,
  canCreate,
  canUpdate: mayUpdate,
  canDelete,
  isExternal = false,
}: NotebookWorkspaceProps) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();

  const groups = groupPages(sections, tabs);
  // Opened from a search: land on the page holding the words, with the find bar already on them.
  const pathname = usePathname();
  const params = useSearchParams();
  const find = params.get("find")?.trim() ?? "";
  // A notebook just made comes with its id on the link, so the switcher opens on its name box.
  const nameNotebookId = Number(params.get(NAME_NOTEBOOK)) || null;
  const [found] = useState(() => firstPageWith(groups, find));
  const [activeSectionId, setActiveSectionId] = useState<number | null>(
    found?.NoteSectionId ?? sections[0]?.NoteSectionId ?? null,
  );
  const group =
    groups.find((g) => g.section && g.section.NoteSectionId === activeSectionId) ?? groups[0]!;
  const section = group.section;
  const pages = group.pages;
  const [activePageId, setActivePageId] = useState<number | null>(found?.NoteTabId ?? null);
  const page = pages.find((p) => p.NoteTabId === activePageId) ?? pages[0] ?? undefined;
  const presence = useEditSession({
    entity: EDIT_SESSION_ENTITIES.notePage.name,
    entityId: page?.NoteTabId ?? null,
    canEdit: mayUpdate,
  });
  const canUpdate = mayUpdate && !presence.viewOnly;
  /** There is a page to write on: a tab, or the whole note, may have none. */
  const canWrite = canUpdate && page !== undefined;
  const pageIndex = page ? pages.indexOf(page) : 0;

  const { draft, changeLayout, setTitle, setStatus, markSaved } = usePageDraft(page);
  const [noteTitle, setNoteTitle] = useState(note.Title ?? "");
  const [noteTitleDirty, setNoteTitleDirty] = useState(false);
  const unsaved = draft.dirty || noteTitleDirty;
  useUnsavedChangesGuard(unsaved);

  // Leaving the workspace with words still unsaved asks first, and carries on once answered.
  const [leaving, setLeaving] = useState(false);
  const resumeNav = useRef<(() => void) | null>(null);
  useEffect(() => {
    const onBeforeNavigate = (event: Event) => {
      if (!unsaved) return;
      event.preventDefault();
      resumeNav.current = (event as CustomEvent<{ resume: () => void }>).detail.resume;
      setLeaving(true);
    };
    window.addEventListener("before-navigate", onBeforeNavigate);
    return () => window.removeEventListener("before-navigate", onBeforeNavigate);
  }, [unsaved]);

  const [selectedImageId, setSelectedImageId] = useState<string | null>(null);
  const [croppingImageId, setCroppingImageId] = useState<string | null>(null);
  const [markingUpId, setMarkingUpId] = useState<string | null>(null);
  // Picture files an edit may have left unused (ADR-0087), checked and removed after a page save.
  const purgeRef = useRef<number[]>([]);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [dockAt, setDockAt] = useState<{ left: number; top: number } | null>(null);
  const [activeSnap, setActiveSnap] = useState<number | null>(null);
  const [guideBox, setGuideBox] = useState<{ left: number; width: number } | null>(null);
  const [beam, setBeam] = useState<{ imageId: string; side: "left" | "right" } | null>(null);
  const [hud, setHud] = useState<{ left: number; top: number; text: string } | null>(null);
  const [ghost, setGhost] = useState<{ src: string; left: number; top: number } | null>(null);
  const [drawer, setDrawer] = useState<"reviews" | "metadata" | null>(null);
  const [templatesView, setTemplatesView] = useState<TemplatesView | null>(null);
  const [quote, setQuote] = useState("");
  const [printOpen, setPrintOpen] = useState(false);
  const [confirm, setConfirm] = useState<"page" | "note" | "tab" | "ungroup" | null>(null);
  const [pageToDelete, setPageToDelete] = useState<number | null>(null);
  const [tabToDelete, setTabToDelete] = useState<number | null>(null);
  const [shelfToDelete, setShelfToDelete] = useState<NotebookWithNotes | null>(null);
  const [afterDiscard, setAfterDiscard] = useState<(() => void) | null>(null);
  // A sticky made from words on one page of the note shows on that page, not on every page.
  const setPassagePages = useCrossLinkMenu()?.setPassagePages;
  const shownPageId = page?.NoteTabId ?? null;
  const passagePages = useMemo<PassagePages>(() => {
    const all = pagesAsWords(groupPages(sections, tabs));
    const holder = (passage: Passage) => {
      const at = pageOfPassage(
        all.map((one) => one.words),
        passage,
      );
      return at === null ? null : all[at]!.page;
    };
    return {
      elsewhere: (passage) => {
        const on = holder(passage);
        return on !== null && on.NoteTabId !== shownPageId;
      },
      open: (passage) => {
        const on = holder(passage);
        if (!on) return;
        const turn = () => {
          setActiveSectionId(on.NoteSectionId ?? null);
          setActivePageId(on.NoteTabId);
        };
        if (draft.dirty) setAfterDiscard(() => turn);
        else turn();
      },
    };
  }, [sections, tabs, shownPageId, draft.dirty, setAfterDiscard]);
  useEffect(() => {
    setPassagePages?.(passagePages);
    return () => setPassagePages?.(null);
  }, [setPassagePages, passagePages]);

  const serverMeta: NoteMetadataFields = {
    ownerName: note.OwnerName ?? "",
    ownerPersonId: String(note.OwnerPersonId ?? ""),
    status: note.StatusKey ?? "",
    targetDate: note.TargetDate ? note.TargetDate.toISOString().slice(0, 10) : "",
    tags: readTags(note.TagsJson),
    visibilityScope: note.VisibilityScope ?? "Shared",
  };
  const [metadata, setMetadata] = useState<NoteMetadataFields>(serverMeta);
  const [savedNoteBaseline, setSavedNoteBaseline] = useState<{
    title: string;
    meta: NoteMetadataFields;
  }>(() => ({ title: note.Title ?? "", meta: serverMeta }));
  const serverMetaKey = JSON.stringify([note.NoteId, note.RowVer, note.Title ?? "", serverMeta]);
  const [fromServerMeta, setFromServerMeta] = useState(serverMetaKey);
  if (fromServerMeta !== serverMetaKey && !noteTitleDirty) {
    setFromServerMeta(serverMetaKey);
    setNoteTitle(note.Title ?? "");
    setMetadata(serverMeta);
    setSavedNoteBaseline({ title: note.Title ?? "", meta: serverMeta });
  }
  const noteTitleRevRef = useRef(0);
  const savingPageRef = useRef(false);
  const gestureCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => gestureCleanupRef.current?.(), []);

  const trackPointerGesture = useCallback(
    (onMove: (move: PointerEvent) => void, onEnd: (end: PointerEvent | null) => void) => {
      gestureCleanupRef.current?.();
      let done = false;
      const finish = (end: PointerEvent | null) => {
        if (done) return;
        done = true;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        if (gestureCleanupRef.current === cleanup) gestureCleanupRef.current = null;
        onEnd(end);
      };
      const onUp = (event: PointerEvent) => finish(event);
      const onCancel = () => finish(null);
      const cleanup = () => finish(null);
      gestureCleanupRef.current = cleanup;
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
    },
    [],
  );

  const pageTitleRef = useRef<HTMLInputElement>(null);
  const columnRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  /** The box the writing is in: what the marks on the page are placed from. */
  const bodyRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<PageCanvasHandle>(null);

  // A note just made opens with its title selected, so the first thing typed names it.
  useEffect(() => {
    if (sessionStorage.getItem(NAME_THE_PAGE) !== "1") return;
    sessionStorage.removeItem(NAME_THE_PAGE);
    pageTitleRef.current?.select();
  }, []);

  /** The notebook has its name: the link stops asking for it, and the rest of the link stays. */
  const clearNameNotebook = useCallback(() => {
    if (nameNotebookId === null) return;
    const rest = new URLSearchParams(params);
    rest.delete(NAME_NOTEBOOK);
    const query = rest.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [nameNotebookId, params, pathname, router]);

  const selected = selectedImageId ? findImage(draft.layout, selectedImageId) : null;
  const markingUpImage = markingUpId ? (findImage(draft.layout, markingUpId)?.image ?? null) : null;

  /**
   * A write answers with the row version it left behind; the screen is read back a moment later.
   * Until it is, the version held here is the current one, so saving twice in quick succession —
   * save, carry on writing, save again — is not refused as if someone else had been editing.
   */
  const [writtenPages, setWrittenPages] = useState<Record<number, number>>({});
  const [writtenNote, setWrittenNote] = useState(0);
  const [writtenTabs, setWrittenTabs] = useState<Record<number, number>>({});
  const pageRowVer = (row: { NoteTabId: number; RowVer: number }) =>
    Math.max(row.RowVer, writtenPages[row.NoteTabId] ?? 0);
  const noteRowVer = Math.max(note.RowVer, writtenNote);
  const [savedForm, setSavedForm] = useState<Followed<
    number,
    { title: string; meta: typeof serverMeta }
  > | null>(null);
  /** The version the title and details were typed over, which their save sends. */
  const noteFormRowVer = useFollowedRowVer(
    noteRowVer,
    { title: note.Title ?? "", meta: serverMeta },
    { title: noteTitle.trim(), meta: metadata },
    savedForm,
  );
  const tabRowVer = (row: { NoteSectionId: number; RowVer: number }) =>
    Math.max(row.RowVer, writtenTabs[row.NoteSectionId] ?? 0);

  const failed = useCallback(
    (error: { code: string; message: string }) => {
      if (error.code === "UNAUTHENTICATED") {
        router.push("/login?reason=expired");
        return;
      }
      toast({ variant: "error", title: error.message });
      if (error.code === "CONFLICT" || error.code === "NOT_FOUND") router.refresh();
    },
    [router, toast],
  );

  const run = useCallback(
    <T,>(call: () => Promise<ActionResult<T>>, onOk?: (data: T) => void, okMessage?: string) =>
      startTransition(async () => {
        try {
          const result = await call();
          if (result.ok) {
            onOk?.(result.data);
            if (okMessage) toast({ variant: "success", title: okMessage });
            router.refresh();
            notifySaved();
          } else {
            failed(result.error);
          }
        } catch {
          failed({ code: "INTERNAL", message: errorsMessages.INTERNAL });
        }
      }),
    [failed, router, toast],
  );

  /**
   * The one Save in the header writes the page and, when it has been renamed, the note — one
   * after the other, and the screen is read back once at the end. Two writes with one read each
   * would race, and the older answer would leave the screen holding a stale row version.
   */
  const savePage = () => {
    if (!canUpdate || savingPageRef.current) return;
    savingPageRef.current = true;
    const savedRev = draft.rev;
    const savedNoteRev = noteTitleRevRef.current;
    const shouldSaveNote = noteTitleDirty;
    const targetTitle = noteTitle.trim();
    const targetMeta = metadata;
    startTransition(async () => {
      try {
        // A note with no page still has a title and details to save.
        if (page) {
          const saved = await updateNoteTabAction({
            noteTabId: page.NoteTabId,
            title: draft.title.trim() || M.untitledPage,
            layout: draft.layout,
            status: draft.status,
            // The version these words were written from, not whatever has reached the screen since:
            // a page saved in another window has to be refused here, not written over.
            rowVer: draft.rowVer,
          });
          if (!saved.ok) {
            failed(saved.error);
            return;
          }
          markSaved(saved.data.RowVer, savedRev);
          setWrittenPages((written) => ({ ...written, [page.NoteTabId]: saved.data.RowVer }));

          // Now the page is written, files no page points at any more go: an older marked-up copy,
          // and a redacted picture's original. The server checks every page before removing one.
          const purge = purgeRef.current;
          if (purge.length > 0) {
            purgeRef.current = [];
            const purged = await purgeNotePicturesAction({
              noteId: note.NoteId,
              fileAttachmentIds: purge,
            });
            if (!purged.ok) purgeRef.current = [...purge, ...purgeRef.current];
          }
        }

        if (shouldSaveNote) {
          const renamed = await updateNoteAction({
            noteId: note.NoteId,
            title: targetTitle,
            ownerName: targetMeta.ownerName,
            ownerPersonId: targetMeta.ownerPersonId,
            status: targetMeta.status || null,
            targetDate: targetMeta.targetDate || null,
            tags: targetMeta.tags,
            visibilityScope: targetMeta.visibilityScope,
            rowVer: noteFormRowVer,
          });
          if (!renamed.ok) {
            failed(renamed.error);
            return;
          }
          setSavedNoteBaseline({ title: targetTitle, meta: targetMeta });
          if (noteTitleRevRef.current === savedNoteRev) {
            setNoteTitle(targetTitle);
            setNoteTitleDirty(false);
          }
          setWrittenNote(renamed.data.RowVer);
          setSavedForm({
            rowVer: renamed.data.RowVer,
            value: { title: targetTitle, meta: targetMeta },
          });
        }

        toast({ variant: "success", title: feedbackMessages.saved });
        router.refresh();
        notifySaved();
      } catch {
        failed({ code: "INTERNAL", message: errorsMessages.INTERNAL });
      } finally {
        savingPageRef.current = false;
      }
    });
  };

  // Ctrl/Cmd + S and the desktop app's Save reach the page through the app's one save shortcut.
  const saveWorkRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    saveWorkRef.current = () => {
      if (unsaved) savePage();
      else toast({ variant: "info", title: M.allSaved });
    };
  });
  useEffect(() => {
    if (!canUpdate || markingUpImage) return;
    return registerSaveWork(() => saveWorkRef.current());
  }, [canUpdate, markingUpImage]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setCroppingImageId(null);
        setSelectedImageId(null);
        setInspectorOpen(false);
      }
    }
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);

  // The workspace fills what the app chrome above it leaves, whatever that is on
  // this route, so the page area and the drawer scroll inside it rather than the
  // window scrolling the whole workspace out of reach.
  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    const fit = () => {
      const box = shell.getBoundingClientRect();
      const top = box.top + window.scrollY;
      // Whatever the shell below the workspace still adds under it.
      const below = Math.max(
        0,
        (document.scrollingElement?.scrollHeight ?? 0) - (top + box.height),
      );
      shell.style.setProperty("--nb-top", `${top + below}px`);
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  // The titles and the status are plain text on the sheet, so clicking one must
  // leave no box around it. Tabbing to one still rings it, so the keyboard keeps
  // its place on the page.
  useEffect(() => {
    const root = document.documentElement;
    const pointer = () => root.setAttribute("data-pointer-focus", "");
    const keyboard = (e: KeyboardEvent) => {
      if (e.key === "Tab") root.removeAttribute("data-pointer-focus");
    };
    window.addEventListener("pointerdown", pointer, true);
    window.addEventListener("keydown", keyboard, true);
    return () => {
      window.removeEventListener("pointerdown", pointer, true);
      window.removeEventListener("keydown", keyboard, true);
      root.removeAttribute("data-pointer-focus");
    };
  }, []);

  // The crop viewfinder dims the rest of the page.
  useEffect(() => {
    document.body.classList.toggle("nb-cropping", Boolean(croppingImageId));
    return () => document.body.classList.remove("nb-cropping");
  }, [croppingImageId]);

  const placeDock = useCallback((imageId: string | null) => {
    if (!imageId) {
      setDockAt(null);
      return;
    }
    const frame = document.getElementById(`nb-frame-${imageId}`);
    if (!frame) {
      setDockAt(null);
      return;
    }
    const rect = frame.getBoundingClientRect();
    const width = 360;
    setDockAt({
      left: Math.max(
        12,
        Math.min(window.innerWidth - width - 12, rect.left + rect.width / 2 - width / 2),
      ),
      top: Math.max(58, rect.top - 48),
    });
  }, []);

  useEffect(() => {
    const frame = requestAnimationFrame(() => placeDock(croppingImageId ? null : selectedImageId));
    return () => cancelAnimationFrame(frame);
  }, [selectedImageId, croppingImageId, draft.layout, placeDock]);

  useEffect(() => {
    const onScrollOrResize = () => placeDock(croppingImageId ? null : selectedImageId);
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [placeDock, selectedImageId, croppingImageId]);

  /* ----------------------------------------------------------------- pictures */

  const changeImage = (imageId: string, change: (image: PageImage) => PageImage) =>
    changeLayout((layout) => mapImage(layout, imageId, change));

  const startResize = (event: ReactPointerEvent, imageId: string, handle: ResizeHandle) => {
    event.preventDefault();
    event.stopPropagation();
    const found = findImage(draft.layout, imageId);
    const column = columnRef.current;
    if (!found || !column) return;
    setSelectedImageId(imageId);
    const columnBox = column.getBoundingClientRect();
    setGuideBox({ left: columnBox.left, width: columnBox.width });
    const columnWidth = columnBox.width;
    const startX = event.clientX;
    const startPct = found.image.widthPct;
    const grow = handle === "right" || handle === "br" ? 1 : -1;
    const frame = document.getElementById(`nb-frame-${imageId}`);
    frame?.classList.add("is-resizing");

    const onMove = (move: PointerEvent) => {
      const delta = ((move.clientX - startX) / columnWidth) * 100 * grow;
      const raw = clampWidth(startPct + delta * 2);
      const snap = snapWidth(raw);
      setActiveSnap(snap);
      changeImage(imageId, (image) => ({ ...image, widthPct: snap ?? raw }));
      // The telemetry pill follows the pointer with the size the picture is taking.
      const box = frame?.getBoundingClientRect();
      setHud({
        left: Math.min(window.innerWidth - 180, move.clientX + 14),
        top: Math.max(60, move.clientY - 32),
        text: box
          ? `${Math.round(box.width)} × ${Math.round(box.height)} · ${snap ?? raw}%`
          : `${snap ?? raw}%`,
      });
    };
    trackPointerGesture(onMove, () => {
      frame?.classList.remove("is-resizing");
      setGuideBox(null);
      setActiveSnap(null);
      setHud(null);
    });
  };

  const startPairDrag = (event: ReactPointerEvent, imageId: string) => {
    event.preventDefault();
    event.stopPropagation();
    const dragged = findImage(draft.layout, imageId);
    if (!dragged || dragged.inBento) return;
    setGhost({ src: dragged.image.src, left: event.clientX + 14, top: event.clientY + 14 });

    /** The picture under the pointer, and which side of it the dragged one would take. */
    const dropTarget = (x: number, y: number) => {
      const over = document.elementFromPoint(x, y)?.closest('[data-standalone="true"]');
      const targetId = over instanceof HTMLElement ? (over.dataset.imgId ?? null) : null;
      if (!targetId || targetId === imageId || !over) return null;
      const box = over.getBoundingClientRect();
      return { imageId: targetId, side: x < box.left + box.width / 2 ? "left" : "right" } as const;
    };

    const onMove = (move: PointerEvent) => {
      setGhost({ src: dragged.image.src, left: move.clientX + 14, top: move.clientY + 14 });
      setBeam(dropTarget(move.clientX, move.clientY));
    };
    trackPointerGesture(onMove, (up) => {
      const target = up ? dropTarget(up.clientX, up.clientY) : null;
      setGhost(null);
      setBeam(null);
      if (target) {
        changeLayout((layout) => pairImages(layout, imageId, target.imageId, target.side));
        setSelectedImageId(null);
        toast({ variant: "success", title: M.paired });
      }
    });
  };

  const startSplitDrag = (event: ReactPointerEvent, blockId: string) => {
    event.preventDefault();
    const strip = document.getElementById(`nb-strip-${blockId}`);
    if (!strip) return;
    const rect = strip.getBoundingClientRect();
    const onMove = (move: PointerEvent) => {
      const ratio = ((move.clientX - rect.left) / rect.width) * 100;
      changeLayout((layout) => splitBento(layout, blockId, ratio));
    };
    trackPointerGesture(onMove, () => undefined);
  };

  const startPan = (event: ReactPointerEvent, imageId: string) => {
    event.preventDefault();
    const found = findImage(draft.layout, imageId);
    if (!found) return;
    const startX = event.clientX;
    const startY = event.clientY;
    const { panX, panY } = found.image;
    const onMove = (move: PointerEvent) => {
      changeImage(imageId, (image) => ({
        ...image,
        panX: Math.max(0, Math.min(100, panX - (move.clientX - startX) / 4)),
        panY: Math.max(0, Math.min(100, panY - (move.clientY - startY) / 4)),
      }));
    };
    trackPointerGesture(onMove, () => undefined);
  };

  const zoomImage = (imageId: string, delta: number) =>
    changeImage(imageId, (image) => ({
      ...image,
      zoom: Math.max(1, Math.min(4, Number((image.zoom + delta).toFixed(2)))),
    }));

  /* ------------------------------------------------------------- sticky notes */

  const addSticky = () =>
    changeLayout((layout) => ({
      ...layout,
      stickyNotes: [...layout.stickyNotes, newStickyNote(layout.stickyNotes)],
    }));

  const changeSticky = (id: string, change: (note: StickyNote) => StickyNote) =>
    changeLayout((layout) => ({
      ...layout,
      stickyNotes: layout.stickyNotes.map((n) => (n.id === id ? change(n) : n)),
    }));

  const removeSticky = (id: string) =>
    changeLayout((layout) => ({
      ...layout,
      stickyNotes: layout.stickyNotes.filter((n) => n.id !== id),
    }));

  const startStickyDrag = (event: ReactPointerEvent, id: string) => {
    event.preventDefault();
    const sticky = draft.layout.stickyNotes.find((n) => n.id === id);
    const sheet = sheetRef.current;
    if (!sticky || !sheet) return;
    const startX = event.clientX;
    const startY = event.clientY;
    const { x, y } = sticky;
    const onMove = (move: PointerEvent) => {
      changeSticky(id, (n) => ({
        ...n,
        x: Math.max(8, Math.min(PAGE_SHEET_WIDTH - 16, x + move.clientX - startX)),
        y: Math.max(8, y + move.clientY - startY),
      }));
    };
    trackPointerGesture(onMove, () => undefined);
  };

  /* ------------------------------------------------------------------- the page */

  const words = countWords(
    draft.layout.blocks
      .map((b) => (b.type === "flow" ? b.html.replace(/<[^>]*>/g, " ") : ""))
      .join(" "),
  );

  const pageNumber = page
    ? formatPageNumber(section?.PageNumberStyle ?? null, pageIndex, pages.length, {
        pageOf: M.pageOf,
      })
    : "";

  const notebook = notebooks.find((n) => n.NotebookId === note.NotebookId) ?? null;
  const openComments = comments.filter((c) => c.StatusKey === "open").length;

  const unsavedPageTitle = draft.title.trim() || M.untitledPage;

  /** Runs next now, or once the user agrees to discard the open page's edits. */
  const guard = (next: () => void) => {
    if (draft.dirty) setAfterDiscard(() => next);
    else next();
  };

  const stepPage = (delta: number) => {
    const next = pages[pageIndex + delta];
    if (next) guard(() => setActivePageId(next.NoteTabId));
  };

  const deletingTab = sections.find((s) => s.NoteSectionId === tabToDelete) ?? null;
  const deletingTabPages =
    groups.find((g) => g.section?.NoteSectionId === tabToDelete)?.pages.length ?? 0;
  const tabOrder = sections.map((s) => ({ id: s.NoteSectionId, rowVer: tabRowVer(s) }));
  const pagesFull = tabs.length >= NOTE_PAGES_MAX;

  const movePage = (offset: -1 | 1) => {
    const neighbour = pages[pageIndex + offset];
    if (!page || !neighbour) return;
    run(() =>
      reorderNoteTabsAction({
        noteId: note.NoteId,
        order: swapInOrder(
          tabs.map((p) => ({ id: p.NoteTabId, rowVer: pageRowVer(p) })),
          page.NoteTabId,
          neighbour.NoteTabId,
        ),
      }),
    );
  };

  const movePageToTab = (sectionId: number) => {
    if (!page) return;
    run(
      () => moveNoteTabAction({ noteTabId: page.NoteTabId, sectionId, rowVer: pageRowVer(page) }),
      () => {
        setActiveSectionId(sectionId);
        setActivePageId(page.NoteTabId);
      },
    );
  };

  const removePage = () => {
    const target = pages.find((p) => p.NoteTabId === pageToDelete) ?? page;
    if (!target) return;
    const index = pages.indexOf(target);
    run(
      () => deleteNoteTabAction({ noteTabId: target.NoteTabId, rowVer: pageRowVer(target) }),
      () => {
        setConfirm(null);
        setPageToDelete(null);
        setActivePageId(pages[index + 1]?.NoteTabId ?? pages[index - 1]?.NoteTabId ?? null);
      },
    );
  };

  const moveTab = (offset: -1 | 1, sectionId = section?.NoteSectionId) => {
    const at = sections.findIndex((s) => s.NoteSectionId === sectionId);
    const tab = sections[at];
    const neighbour = sections[at + offset];
    if (!tab || !neighbour) return;
    run(() =>
      reorderNoteSectionsAction({
        noteId: note.NoteId,
        order: swapInOrder(tabOrder, tab.NoteSectionId, neighbour.NoteSectionId),
      }),
    );
  };

  const renameTab = (sectionId: number, title: string, opened: Followed<number, string>) => {
    const tab = sections.find((s) => s.NoteSectionId === sectionId);
    if (!tab) return;
    run(
      () =>
        updateNoteSectionAction({
          sectionId,
          title,
          pageNumberStyle: tab.PageNumberStyle,
          rowVer: editRowVer(opened, { rowVer: tabRowVer(tab), value: tab.Title }, sameText),
        }),
      (updated) => setWrittenTabs((written) => ({ ...written, [sectionId]: updated.RowVer })),
      feedbackMessages.saved,
    );
  };

  /** The × sits on the tab itself, so a tab other than the open one can be the one to go. */
  const removeTab = () => {
    const tab = sections.find((s) => s.NoteSectionId === tabToDelete);
    if (!tab) return;
    const at = sections.indexOf(tab);
    const next = sections[at + 1] ?? sections[at - 1] ?? null;
    run(
      () => deleteNoteSectionAction({ sectionId: tab.NoteSectionId, rowVer: tabRowVer(tab) }),
      () => {
        setConfirm(null);
        setTabToDelete(null);
        if (tab.NoteSectionId === activeSectionId) {
          setActiveSectionId(next?.NoteSectionId ?? null);
          setActivePageId(null);
        }
      },
    );
  };

  const removeTabs = () =>
    run(
      () => ungroupNoteSectionsAction({ noteId: note.NoteId, order: tabOrder }),
      () => {
        setConfirm(null);
        setActiveSectionId(null);
      },
    );

  const removeNote = () =>
    run(
      () => deleteNoteAction({ noteId: note.NoteId, rowVer: noteRowVer }),
      () => {
        setConfirm(null);
        router.push(notesListHref(note.ProjectId));
      },
    );

  /**
   * A new note, made on the shelf it was asked for and opened at once, ready to be named. When the
   * shelf is new too, the link asks for its name instead, since that is the one still unnamed.
   */
  const newNoteIn = (notebookId: number | null, nameTheNotebook = false) =>
    run(
      () =>
        createNoteAction({
          // The note is made in the shelf's own project, so it can be put on that shelf. From the
          // shared space the switcher shows shelves from projects of their own, and a note made
          // without one would be refused the shelf and left on no shelf at all.
          projectId: spaceForNoteOnShelf(notebooks, notebookId, note.ProjectId),
          title: M.newNoteInNotebook,
        }),
      (created) => {
        const opens =
          nameTheNotebook && notebookId !== null
            ? `${noteHref(created)}?${NAME_NOTEBOOK}=${notebookId}`
            : noteHref(created);
        if (!nameTheNotebook) sessionStorage.setItem(NAME_THE_PAGE, "1");
        if (notebookId === null) {
          router.push(opens);
          return;
        }
        void moveNoteToNotebookAction({
          noteId: created.NoteId,
          notebookId,
          rowVer: created.RowVer,
        }).then((moved) => {
          // The note is made either way; only the shelf it lands on can fail.
          if (!moved.ok) toast({ variant: "error", title: moved.error.message });
          router.push(opens);
        });
      },
    );

  /** Renaming a note from the switcher keeps everything else it carries. */
  const renameTreeNote = (item: NotebookNote, title: string, opened: Followed<number, string>) =>
    run(
      () =>
        updateNoteAction({
          noteId: item.NoteId,
          title,
          ownerName: item.OwnerName,
          ownerPersonId: item.OwnerPersonId,
          status: item.StatusKey as NoteRow["StatusKey"],
          targetDate: item.TargetDate,
          tags: readTags(item.TagsJson),
          visibilityScope: item.VisibilityScope,
          rowVer: editRowVer(
            opened,
            {
              rowVer: item.NoteId === note.NoteId ? noteRowVer : item.RowVer,
              value: item.Title ?? "",
            },
            sameText,
          ),
        }),
      (updated) => {
        if (item.NoteId === note.NoteId) {
          setNoteTitle(title);
          setSavedNoteBaseline((current) => ({ ...current, title }));
          setWrittenNote(updated.RowVer);
        }
      },
      feedbackMessages.saved,
    );

  const removeNotebook = () => {
    if (!shelfToDelete) return;
    run(
      () =>
        deleteNotebookAction({
          notebookId: shelfToDelete.NotebookId,
          rowVer: shelfToDelete.RowVer,
        }),
      () => setShelfToDelete(null),
      feedbackMessages.deleted,
    );
  };

  const moveToNotebook = (notebookId: number | null) =>
    run(
      () => moveNoteToNotebookAction({ noteId: note.NoteId, notebookId, rowVer: noteRowVer }),
      (updated) => setWrittenNote(updated.RowVer),
      feedbackMessages.saved,
    );

  const addPage = () =>
    guard(() =>
      run(
        () =>
          createNoteTabAction({
            noteId: note.NoteId,
            title: M.newPageTitle(pages.length + 1),
            sectionId: section?.NoteSectionId ?? null,
          }),
        (created) => setActivePageId(created.NoteTabId),
      ),
    );

  const addTab = () =>
    guard(() =>
      run(
        () =>
          createNoteSectionAction({
            noteId: note.NoteId,
            title: M.newTabTitle(sections.length + 1),
            pageTitle: M.firstPageTitle,
          }),
        (created) => {
          setActiveSectionId(created.NoteSectionId);
          setActivePageId(created.FirstPageId);
        },
      ),
    );

  const setPageNumberStyle = (style: PageNumberStyle) => {
    if (!section) return;
    run(
      () =>
        updateNoteSectionAction({
          sectionId: section.NoteSectionId,
          title: section.Title,
          pageNumberStyle: style,
          rowVer: tabRowVer(section),
        }),
      (updated) =>
        setWrittenTabs((written) => ({ ...written, [section.NoteSectionId]: updated.RowVer })),
    );
  };

  const applyTemplate = (template: PageTemplate, mode: "replace" | "new-page") => {
    // A template lays out the writing; the pictures on a page are the ones its
    // author puts there. Its placeholders take this page's values.
    const filled = fillTemplate(template, {
      today: templates.today,
      projectName: templates.projectName,
      notebookName: notebook?.Title ?? null,
      sectionName: section?.Title ?? null,
      author: templates.author,
      pageTitle: mode === "new-page" ? template.name : draft.title,
    });
    const blocks = [newFlowBlock(filled.html, null)];
    if (mode === "new-page") {
      /**
       * The template is written onto the new page before the screen is read back. Laying it on
       * the draft instead would lay it on the page still open, and the switch to the new one
       * would then read that page's stored layout over it: the template would be gone and the
       * open page's own unsaved words with it.
       */
      const layout = {
        fontFamily: template.fontFamily,
        fontSize: template.fontSize,
        blocks,
        stickyNotes: [],
      };
      const pageTitle = filled.title || template.name;
      startTransition(async () => {
        const created = await createNoteTabAction({
          noteId: note.NoteId,
          title: pageTitle,
          sectionId: section?.NoteSectionId ?? null,
        });
        if (!created.ok) {
          failed(created.error);
          return;
        }
        const written = await updateNoteTabAction({
          noteTabId: created.data.NoteTabId,
          title: pageTitle,
          layout,
          status: created.data.StatusKey ?? null,
          rowVer: created.data.RowVer,
        });
        if (!written.ok) {
          failed(written.error);
          return;
        }
        setWrittenPages((pages) => ({
          ...pages,
          [created.data.NoteTabId]: written.data.RowVer,
        }));
        setActivePageId(created.data.NoteTabId);
        router.refresh();
        notifySaved();
      });
      return;
    }
    if (filled.title) setTitle(filled.title);
    changeLayout((layout) => ({
      ...layout,
      fontFamily: template.fontFamily,
      fontSize: template.fontSize,
      blocks,
    }));
  };

  /** A picture set into the text, at the end, with room to write under it. */
  const insertImage = useCallback(
    (image: PageImage) => {
      changeLayout((layout) => ({
        ...layout,
        blocks: [...layout.blocks, newFlowBlock("<p></p>", image)],
      }));
      setSelectedImageId(image.id);
    },
    [changeLayout, setSelectedImageId],
  );

  const changeMarks = useCallback(
    (marks: MarkupShape[]) =>
      changeLayout((layout) => ({ ...layout, marks: marks.length > 0 ? marks : undefined })),
    [changeLayout],
  );
  const pictureIntoText = useCallback(
    (mark: Extract<MarkupShape, { kind: "image" }>) =>
      insertImage(
        newImage(
          { title: mark.alt ?? "", src: mark.src },
          { widthPct: clampWidth(((mark.w * PAGE_SHEET_WIDTH) / PAGE_COLUMN) * 100) },
        ),
      ),
    [insertImage],
  );
  const pastePicture = useCallback(
    (file: File) =>
      void uploadNoteImage(note.NoteId, file.name || "picture.png", file).then((result) => {
        if (result.ok) canvasRef.current?.addPicture(result.src, file.name);
        else toast({ variant: "error", title: result.message });
      }),
    [note.NoteId, toast],
  );
  const storePicture = useCallback(
    (file: Blob) => uploadNoteImage(note.NoteId, pictureFileName(file.type), file),
    [note.NoteId],
  );
  useRoomForMarks(bodyRef, draft.layout.marks ?? NO_MARKS);
  const pageCanvas = useMemo(
    () =>
      canUpdate
        ? {
            pick: (item: GalleryItem) => canvasRef.current?.pick(item),
            lift: (marks: readonly MarkupShape[], at: DOMRect) =>
              canvasRef.current?.lift(marks, at) ?? false,
            storePicture,
          }
        : null,
    [canUpdate, storePicture],
  );

  return (
    <SharedToolbarScope>
      <PageCanvasContext.Provider value={pageCanvas}>
        <div
          ref={shellRef}
          className="relative flex h-[max(36rem,calc(100dvh-var(--nb-top,var(--shell-h))))] min-h-0 w-full flex-col overflow-hidden"
          onClick={() => {
            setSelectedImageId(null);
            setInspectorOpen(false);
          }}
        >
          <WorkspaceHeader
            notebooks={notebooks}
            ungrouped={ungrouped}
            notebook={notebook}
            note={note}
            noteTitle={noteTitle}
            dirty={draft.dirty || noteTitleDirty}
            saving={pending}
            openComments={openComments}
            canCreate={canCreate}
            canUpdate={canUpdate}
            canDelete={canDelete}
            onNewNoteIn={newNoteIn}
            onRenameNotebook={(shelf, title, opened) =>
              run(
                () =>
                  updateNotebookAction({
                    notebookId: shelf.NotebookId,
                    title,
                    rowVer: editRowVer(
                      opened,
                      { rowVer: shelf.RowVer, value: shelf.Title },
                      sameText,
                    ),
                  }),
                undefined,
                feedbackMessages.saved,
              )
            }
            onRenameNote={renameTreeNote}
            onDeleteNotebook={(shelf) => setShelfToDelete(shelf)}
            onDeleteNote={() => setConfirm("note")}
            onNoteTitle={(value) => {
              if (value === noteTitle) return;
              setNoteTitle(value);
              noteTitleRevRef.current += 1;
              setNoteTitleDirty(
                value !== savedNoteBaseline.title ||
                  JSON.stringify(metadata) !== JSON.stringify(savedNoteBaseline.meta),
              );
            }}
            onSave={savePage}
            onPrint={() => setPrintOpen(true)}
            onToggleDrawer={(tab) => setDrawer((current) => (current === tab ? null : tab))}
            onNewNotebook={() =>
              run(
                () =>
                  createNotebookAction({
                    projectId: note.ProjectId,
                    title: M.notebookDefaultTitle,
                  }),
                (created) => newNoteIn(created.NotebookId, true),
              )
            }
            nameNotebookId={nameNotebookId}
            onNamedNotebook={clearNameNotebook}
          />
          <div className="px-3 empty:hidden">
            <EditPresence session={presence} />
          </div>

          <FormatBar
            sections={sections}
            activeSectionId={section?.NoteSectionId ?? null}
            onSelectSection={(id) =>
              guard(() => {
                setActiveSectionId(id);
                setActivePageId(null);
              })
            }
            onAddTab={addTab}
            onRenameTab={renameTab}
            onDeleteTab={(sectionId) => {
              setTabToDelete(sectionId);
              setConfirm("tab");
            }}
            onMoveTab={moveTab}
            onRemoveTabs={() => setConfirm("ungroup")}
            canCreate={canCreate}
            canUpdate={canUpdate}
            canWrite={canWrite}
            layout={draft.layout}
            onFontFamily={(fontFamily) => changeLayout((l) => ({ ...l, fontFamily }))}
            onFontSize={(fontSize) => changeLayout((l) => ({ ...l, fontSize }))}
            pages={pages}
            pageIndex={pageIndex}
            pageLabel={page ? pageNumber || M.pageOf(pageIndex + 1, pages.length) : M.pageOf(0, 0)}
            pageNumberStyle={(section?.PageNumberStyle ?? "page-x-of-y") as PageNumberStyle}
            onStepPage={stepPage}
            onSelectPage={(id) => guard(() => setActivePageId(id))}
            onAddPage={addPage}
            onMovePage={movePage}
            onMovePageToTab={movePageToTab}
            pagesFull={pagesFull}
            onDeletePage={(id) => {
              setPageToDelete(id);
              setConfirm("page");
            }}
            canDelete={canDelete}
            onPageNumberStyle={setPageNumberStyle}
            onAddSticky={addSticky}
            onInsertImage={(image) => canvasRef.current?.addPicture(image.src, image.title)}
            onOpenTemplates={() => setTemplatesView({ kind: "choose" })}
            onSaveAsTemplate={() =>
              setTemplatesView({
                kind: "edit",
                draft: draftFromPage({ title: draft.title, layout: draft.layout }),
                back: null,
              })
            }
            onComment={(text) => {
              setQuote(text);
              setDrawer("reviews");
            }}
            noteId={note.NoteId}
          />

          <div className="relative flex min-h-0 flex-1 overflow-hidden">
            <div className="nb-scroll relative flex-1 overflow-x-hidden overflow-y-auto px-4 py-8 sm:px-10 sm:py-10 lg:px-16">
              {guideBox ? <SnapGuides box={guideBox} active={activeSnap} /> : null}

              {page ? (
                <article
                  ref={sheetRef}
                  data-sticky-sheet=""
                  data-paper=""
                  className="nb-sheet relative mx-auto flex min-h-[780px] max-w-[820px] flex-col justify-between rounded-2xl border border-slate-200/70 bg-white px-7 py-10 shadow-[0_1px_3px_rgba(15,23,42,0.04),0_12px_32px_-16px_rgba(15,23,42,0.08)] transition-colors sm:px-14 sm:py-12 dark:border-slate-800/80 dark:bg-[#111726]"
                >
                  <div ref={columnRef} className="relative w-full">
                    <div className="nb-dim mb-7 space-y-2.5 border-b border-slate-100 pb-5 dark:border-slate-800/80">
                      <input
                        ref={pageTitleRef}
                        type="text"
                        value={draft.title}
                        onChange={(e) => setTitle(e.target.value)}
                        readOnly={!canUpdate}
                        placeholder={M.untitledPage}
                        aria-label={M.pageTitle}
                        data-testid="note-page-title"
                        className="nb-plain-focus w-full bg-transparent text-2xl font-bold tracking-tight text-slate-900 placeholder:text-slate-300 focus:outline-none sm:text-[28px] dark:text-white dark:placeholder:text-slate-700"
                      />
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                        <select
                          value={draft.status}
                          onChange={(e) => setStatus(e.target.value as typeof draft.status)}
                          disabled={!canUpdate}
                          aria-label={M.pageStatus}
                          className="nb-plain-focus cursor-pointer appearance-none rounded-full bg-slate-100 px-2 py-0.5 text-center font-medium text-slate-600 focus:outline-none dark:bg-slate-800 dark:text-slate-300"
                        >
                          <option value="draft">{M.statusDraft}</option>
                          <option value="in-review">{M.statusInReview}</option>
                          <option value="needs-revision">{M.statusNeedsRevision}</option>
                          <option value="approved">{M.statusApproved}</option>
                        </select>
                        <span>·</span>
                        <span className="tabular-nums">
                          {M.wordsAndReadTime(words, readingMinutes(words))}
                        </span>
                      </div>
                    </div>

                    <div
                      ref={bodyRef}
                      className={`relative space-y-6 ${draft.layout.fontFamily}`}
                      style={{ fontSize: draft.layout.fontSize }}
                    >
                      {/* The editors hold their own text, so a page change remounts them. */}
                      <BlockList
                        key={page?.NoteTabId ?? 0}
                        findSeed={page && found?.NoteTabId === page.NoteTabId ? find : undefined}
                        views={(page && views[page.NoteTabId]) || {}}
                        blocks={draft.layout.blocks}
                        noteId={note.NoteId}
                        selectedImageId={selectedImageId}
                        beam={beam}
                        croppingImageId={croppingImageId}
                        readOnly={!canUpdate}
                        onBlockHtml={(blockId, html) =>
                          changeLayout((layout) => ({
                            ...layout,
                            blocks: layout.blocks.map((b) =>
                              b.id === blockId && b.type === "flow" ? { ...b, html } : b,
                            ),
                          }))
                        }
                        onSelectImage={setSelectedImageId}
                        onCropImage={(id) => {
                          setSelectedImageId(id);
                          setCroppingImageId(id);
                        }}
                        onCropDone={() => setCroppingImageId(null)}
                        onResizeStart={startResize}
                        onPairDragStart={startPairDrag}
                        onSplitDragStart={startSplitDrag}
                        onCaption={(id, caption) =>
                          changeImage(id, (image) => ({ ...image, caption }))
                        }
                        onPan={startPan}
                        onZoom={zoomImage}
                        onEqualize={(id) => changeLayout((l) => equalizeBento(l, id))}
                        onSwap={(id) => changeLayout((l) => swapBento(l, id))}
                        onUnpair={(id) => changeLayout((l) => unpairBento(l, id))}
                      />
                      {canUpdate ? null : <PageMarks marks={draft.layout.marks ?? NO_MARKS} />}
                    </div>
                  </div>

                  {canUpdate ? (
                    <PageCanvas
                      key={`canvas-${page?.NoteTabId ?? 0}`}
                      ref={canvasRef}
                      marks={draft.layout.marks ?? NO_MARKS}
                      onChange={changeMarks}
                      onPictureIntoText={pictureIntoText}
                      onPasteFile={pastePicture}
                      storePicture={storePicture}
                      sheetRef={sheetRef}
                      bodyRef={bodyRef}
                    />
                  ) : null}

                  <StickyLayer
                    key={page?.NoteTabId ?? 0}
                    notes={draft.layout.stickyNotes}
                    readOnly={!canUpdate}
                    onDragStart={startStickyDrag}
                    onColour={(id, colour) => changeSticky(id, (n) => ({ ...n, colour }))}
                    onText={(id, text) => changeSticky(id, (n) => ({ ...n, text }))}
                    onRemove={removeSticky}
                    onHide={(id, hidden) => changeSticky(id, (n) => ({ ...n, hidden }))}
                  />

                  <footer className="nb-dim mt-14 flex items-center justify-between border-t border-slate-100 pt-4 text-[11px] text-slate-400 dark:border-slate-800/80">
                    <span className="truncate">
                      {notebook ? `${notebook.Title} · ` : ""}
                      {note.Title ?? M.untitled}
                    </span>
                    {pageNumber ? (
                      <span className="shrink-0 font-mono tabular-nums">{pageNumber}</span>
                    ) : null}
                  </footer>
                </article>
              ) : (
                <section
                  data-testid="note-no-pages"
                  className="mx-auto flex min-h-[420px] max-w-[820px] flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-slate-300 px-7 text-center dark:border-slate-700"
                >
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    {section ? M.emptyTab : M.noPages}
                  </p>
                  {canCreate ? (
                    <button
                      type="button"
                      onClick={addPage}
                      disabled={pagesFull || pending}
                      data-testid="note-empty-add-page"
                      className={buttonClass("primary")}
                    >
                      {M.addPage}
                    </button>
                  ) : null}
                </section>
              )}
            </div>

            {drawer ? (
              <ReviewsDrawer
                key={note.NoteId}
                tab={drawer}
                note={note}
                notebooks={notebooks}
                onMoveToNotebook={moveToNotebook}
                notebook={notebook}
                page={page}
                comments={comments}
                quote={quote}
                words={words}
                canUpdate={canUpdate}
                canDelete={canDelete}
                isExternal={isExternal}
                metadata={metadata}
                onMetadata={(fields) => {
                  if (JSON.stringify(fields) === JSON.stringify(metadata)) return;
                  setMetadata(fields);
                  noteTitleRevRef.current += 1;
                  setNoteTitleDirty(
                    noteTitle !== savedNoteBaseline.title ||
                      JSON.stringify(fields) !== JSON.stringify(savedNoteBaseline.meta),
                  );
                }}
                onQuote={setQuote}
                onTab={setDrawer}
                onClose={() => setDrawer(null)}
                onRun={(call, onOk) => run(call as never, onOk)}
              />
            ) : null}
          </div>

          <ConfirmDialog
            open={confirm === "page"}
            onOpenChange={(open) => {
              if (!open) {
                setConfirm(null);
                setPageToDelete(null);
              }
            }}
            title={M.deletePage}
            body={M.deletePageConfirm(
              pages.find((p) => p.NoteTabId === pageToDelete)?.Title ?? M.page,
            )}
            confirmLabel={actionsMessages.delete}
            pending={pending}
            onConfirm={removePage}
          />

          <ConfirmDialog
            open={confirm === "tab"}
            onOpenChange={(open) => {
              if (!open) {
                setConfirm(null);
                setTabToDelete(null);
              }
            }}
            title={M.deleteTab}
            body={M.deleteTabConfirm(deletingTab?.Title ?? M.tab, deletingTabPages)}
            confirmLabel={actionsMessages.delete}
            pending={pending}
            onConfirm={removeTab}
          />

          <ConfirmDialog
            open={confirm === "ungroup"}
            onOpenChange={(open) => !open && setConfirm(null)}
            title={M.removeTabs}
            body={M.removeTabsConfirm}
            confirmLabel={M.removeTabs}
            pending={pending}
            onConfirm={removeTabs}
          />

          <ConfirmDialog
            open={shelfToDelete !== null}
            onOpenChange={(open) => !open && setShelfToDelete(null)}
            title={M.deleteNotebook}
            body={M.deleteNotebookConfirm}
            confirmLabel={actionsMessages.delete}
            pending={pending}
            onConfirm={removeNotebook}
          />

          <ConfirmDialog
            open={confirm === "note"}
            onOpenChange={(open) => !open && setConfirm(null)}
            title={M.deleteNote}
            body={M.deleteNoteConfirm}
            confirmLabel={actionsMessages.delete}
            pending={pending}
            onConfirm={removeNote}
          />

          <ConfirmDialog
            open={leaving}
            onOpenChange={(open) => {
              if (!open) {
                resumeNav.current = null;
                setLeaving(false);
              }
            }}
            title={feedbackMessages.unsavedChangesTitle}
            body={M.unsavedWork(draft.dirty ? unsavedPageTitle : null, noteTitleDirty)}
            confirmLabel={feedbackMessages.discard}
            onConfirm={() => {
              const resume = resumeNav.current;
              resumeNav.current = null;
              setLeaving(false);
              resume?.();
            }}
          />

          <ConfirmDialog
            open={afterDiscard !== null}
            onOpenChange={(open) => !open && setAfterDiscard(null)}
            title={M.discardTitle}
            body={M.unsavedWork(unsavedPageTitle, false)}
            confirmLabel={feedbackMessages.discard}
            onConfirm={() => {
              const next = afterDiscard;
              setAfterDiscard(null);
              next?.();
            }}
          />

          {hud ? (
            <span
              aria-hidden="true"
              className="pointer-events-none fixed z-50 rounded-full bg-slate-900/90 px-3 py-1 font-mono text-[11px] tabular-nums text-white shadow-lg"
              style={{ left: hud.left, top: hud.top }}
            >
              {hud.text}
            </span>
          ) : null}

          {ghost ? (
            <div
              aria-hidden="true"
              className="pointer-events-none fixed z-50 w-40 overflow-hidden rounded-xl border border-cyan-400 opacity-90 shadow-2xl"
              style={{ left: ghost.left, top: ghost.top }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={ghost.src} alt="" className="h-20 w-full object-cover" />
              <div className="truncate bg-slate-900/90 px-2 py-1 text-[10px] text-white">
                {M.dropToPair}
              </div>
            </div>
          ) : null}

          {printOpen ? (
            <PrintPreview
              note={note}
              notebook={notebook}
              section={section}
              pages={pages}
              views={views}
              onClose={() => setPrintOpen(false)}
            />
          ) : null}

          {markingUpImage && canUpdate ? (
            <ImageEditor
              image={markingUpImage}
              noteId={note.NoteId}
              onClose={() => setMarkingUpId(null)}
              onSaved={(edit) => {
                changeImage(markingUpImage.id, (image) => ({
                  ...image,
                  src: edit.src,
                  originalSrc: edit.originalSrc,
                  markup: edit.markup,
                }));
                purgeRef.current = [...purgeRef.current, ...edit.purge].slice(-50);
                toast({ variant: "success", title: markupMessages.saved });
              }}
            />
          ) : null}

          {selected && dockAt && canUpdate ? (
            <ImageDock
              image={selected.image}
              inBento={selected.inBento}
              at={dockAt}
              inspectorOpen={inspectorOpen}
              onToggleInspector={() => setInspectorOpen((open) => !open)}
              onAlign={(align) =>
                changeImage(selected.image.id, (image) => ({
                  ...image,
                  align,
                  widthPct: widthForAlign(align, image.widthPct),
                }))
              }
              onStyle={(key, value) =>
                changeImage(selected.image.id, (image) => ({ ...image, [key]: value }))
              }
              onFilter={(key, value) =>
                changeImage(selected.image.id, (image) => ({
                  ...image,
                  filters: { ...image.filters, [key]: value, preset: "original" },
                }))
              }
              onPreset={(preset, values) =>
                changeImage(selected.image.id, (image) => ({
                  ...image,
                  filters: { ...values, preset },
                }))
              }
              onCrop={() => setCroppingImageId(selected.image.id)}
              onMarkUp={() => {
                setInspectorOpen(false);
                setMarkingUpId(selected.image.id);
              }}
              onPair={() => {
                const other = draft.layout.blocks.find(
                  (b) => b.type === "flow" && b.image && b.image.id !== selected.image.id,
                );
                if (other && other.type === "flow" && other.image) {
                  changeLayout((layout) =>
                    pairImages(layout, selected.image.id, other.image!.id, "left"),
                  );
                  setSelectedImageId(null);
                  toast({ variant: "success", title: M.paired });
                } else {
                  toast({ variant: "error", title: M.pairHint });
                }
              }}
              onFree={() => {
                const { id, src, title } = selected.image;
                const frame = document.getElementById(`nb-frame-${id}`);
                const at = (frame?.querySelector("img") ?? frame)?.getBoundingClientRect();
                // It leaves the text only once it is on the page, which may have no room for it.
                if (!at || !canvasRef.current?.addPictureAt(src, title, at)) return;
                changeLayout((layout) => ({
                  ...layout,
                  blocks: layout.blocks.map((b) =>
                    b.type === "flow" && b.image?.id === id ? { ...b, image: null } : b,
                  ),
                }));
                setSelectedImageId(null);
              }}
              onDuplicate={() => {
                const copy: PageImage = {
                  ...selected.image,
                  id: newBlockId("img"),
                  align: "center",
                  widthPct: 75,
                };
                insertImage(copy);
              }}
              onDelete={() => {
                changeLayout((layout) => ({
                  ...layout,
                  blocks: layout.blocks
                    .map((b) => {
                      if (b.type === "flow" && b.image?.id === selected.image.id) {
                        return { ...b, image: null };
                      }
                      if (b.type === "bento") {
                        const kept = b.images.filter((i) => i.id !== selected.image.id);
                        return kept.length === b.images.length ? b : { ...b, images: kept };
                      }
                      return b;
                    })
                    .filter((b) => b.type !== "bento" || b.images.length > 0),
                }));
                setSelectedImageId(null);
              }}
            />
          ) : null}
        </div>
        <PageTemplates
          view={templatesView}
          onView={setTemplatesView}
          setup={templates}
          projectId={note.ProjectId}
          notebookName={notebook?.Title ?? null}
          onApply={applyTemplate}
        />
      </PageCanvasContext.Provider>
    </SharedToolbarScope>
  );
}

/** The note's tags as stored: a JSON array of short strings, or nothing at all. */
function readTags(json: string | null): string[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === "string") : [];
  } catch {
    return [];
  }
}

/** The magnetic guides, drawn over the writing column while a picture is being resized. */
function SnapGuides({
  box,
  active,
}: {
  box: { left: number; width: number };
  active: number | null;
}) {
  const centre = box.left + box.width / 2;
  return (
    <div className="pointer-events-none fixed inset-0 z-30">
      {SNAP_HARMONICS.map((harmonic) => {
        const half = (box.width * (harmonic / 100)) / 2;
        return (
          <span key={harmonic}>
            <span
              className={`nb-guide ${active === harmonic ? "is-active" : ""}`}
              style={{ left: `${centre - half}px` }}
            />
            <span
              className={`nb-guide ${active === harmonic ? "is-active" : ""}`}
              style={{ left: `${centre + half}px` }}
            />
          </span>
        );
      })}
    </div>
  );
}
