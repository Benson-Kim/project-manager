"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { parsePageLayout, type PageLayout, type PageStatus } from "../../schemas/page-layout";
import type { NoteTabRow } from "../../schemas/note";

/**
 * The page a person is working on (ADR-0084): its layout, its title and its review status, plus
 * whether any of it is still unsaved. Switching page reads the new page's stored layout; nothing
 * is written until the page is saved, so a discard is just a re-read.
 */

export interface PageDraft {
  layout: PageLayout;
  title: string;
  status: PageStatus;
  dirty: boolean;
  /**
   * The version of the stored row this draft was read from, which is what a save has to be
   * written against. A draft with unsaved words keeps it while newer rows arrive, so saving
   * words written against an older page is refused rather than quietly overwriting whoever
   * saved in between.
   */
  rowVer: number;
}

/**
 * Which draft a re-read of the page leaves on screen. Words still unsaved stay, and the version
 * they were written from stays with them: a row that arrived from someone else's save is not the
 * row these words belong to, and saving them against it would wipe that save out.
 */
export function reconcileDraft(
  current: PageDraft,
  stored: PageDraft,
  samePage: boolean,
): PageDraft {
  return samePage && current.dirty ? current : stored;
}

export function usePageDraft(page: NoteTabRow | undefined) {
  const read = useCallback(
    (row: NoteTabRow | undefined): PageDraft => ({
      layout: parsePageLayout(row?.LayoutJson ?? null, row?.Content ?? null),
      title: row?.Title ?? "",
      status: (row?.StatusKey as PageStatus | null) ?? "draft",
      dirty: false,
      rowVer: row?.RowVer ?? 0,
    }),
    [],
  );

  const [draft, setDraft] = useState<PageDraft>(() => read(page));
  const pageId = page?.NoteTabId;
  const lastPageId = useRef(pageId);
  const lastRowVer = useRef(page?.RowVer);

  useEffect(() => {
    // A different page always starts from the stored row. The same page, read back after a save,
    // starts clean from it too — but only while nothing is unsaved: a read that lands mid-sentence
    // must never take the words out from under whoever is writing them.
    const samePage = lastPageId.current === pageId;
    const sameRow = lastRowVer.current === page?.RowVer;
    if (samePage && sameRow) return;
    lastPageId.current = pageId;
    lastRowVer.current = page?.RowVer;
    setDraft((current) => reconcileDraft(current, read(page), samePage));
  }, [page, pageId, read]);

  const changeLayout = useCallback((next: (layout: PageLayout) => PageLayout) => {
    setDraft((d) => ({ ...d, layout: next(d.layout), dirty: true }));
  }, []);

  const setTitle = useCallback((title: string) => {
    setDraft((d) => ({ ...d, title, dirty: true }));
  }, []);

  const setStatus = useCallback((status: PageStatus) => {
    setDraft((d) => ({ ...d, status, dirty: true }));
  }, []);

  /** The page is written: the words on screen are now the stored ones, at the version it left. */
  const markSaved = useCallback((rowVer: number) => {
    setDraft((d) => ({ ...d, dirty: false, rowVer }));
  }, []);

  const reset = useCallback(() => setDraft(read(page)), [page, read]);

  return { draft, changeLayout, setTitle, setStatus, markSaved, reset };
}
