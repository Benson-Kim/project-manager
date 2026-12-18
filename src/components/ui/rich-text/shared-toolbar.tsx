"use client";

import dynamic from "next/dynamic";
import type { Editor } from "@tiptap/react";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

const EditorToolbar = dynamic(() => import("./editor-toolbar").then((m) => m.EditorToolbar), {
  ssr: false,
});

/**
 * One formatting strip for a page made of several rich-text boxes (meeting
 * minutes: the objective, the description, each discussion point, each added
 * section, the summary and the conclusion). Without this each box carries its
 * own strip and the page is a ladder of toolbars.
 *
 * The strip follows the box last worked in and keeps acting on it while a
 * control is used, because clicking a button does not count as leaving the box.
 * Until a box is worked in, and when the one it followed goes away, it serves the
 * first box on the page, so it is live before anything is clicked. Every box keeps its own keyboard shortcuts, so nothing
 * here is the only way to reach a format.
 */

interface BoundEditor {
  editor: Editor;
  openLink: () => void;
  /** Where the box is on the page. */
  place: Element;
}

interface SharedToolbar {
  active: BoundEditor | null;
  /** A box has appeared. It gets the strip only when no other box has it. */
  join: (bound: BoundEditor) => void;
  /** A box is being worked in. */
  take: (editor: Editor) => void;
  release: (editor: Editor) => void;
}

const SharedToolbarContext = createContext<SharedToolbar | null>(null);

export function useSharedToolbar(): SharedToolbar | null {
  return useContext(SharedToolbarContext);
}

/** Boxes arrive in whatever order their editors load, so the first is read from the page. */
function firstOnPage(boxes: readonly BoundEditor[]): BoundEditor | null {
  return boxes.reduce<BoundEditor | null>((first, box) => {
    if (!first) return box;
    const order = first.place.compareDocumentPosition(box.place);
    return order & Node.DOCUMENT_POSITION_PRECEDING ? box : first;
  }, null);
}

export function SharedToolbarScope({ children }: { children: ReactNode }) {
  const [boxes, setBoxes] = useState<readonly BoundEditor[]>([]);
  const [taken, setTaken] = useState<Editor | null>(null);

  const join = useCallback((bound: BoundEditor) => {
    setBoxes((all) => [...all.filter((box) => box.editor !== bound.editor), bound]);
  }, []);

  const release = useCallback((editor: Editor) => {
    setBoxes((all) => all.filter((box) => box.editor !== editor));
    setTaken((current) => (current === editor ? null : current));
  }, []);

  const active = boxes.find((box) => box.editor === taken) ?? firstOnPage(boxes);
  const value = useMemo<SharedToolbar>(
    () => ({ active, join, take: setTaken, release }),
    [active, join, release],
  );

  return <SharedToolbarContext.Provider value={value}>{children}</SharedToolbarContext.Provider>;
}

/**
 * The strip itself: put it once, above the boxes it serves. `inline` is for a
 * page that already has a bar of its own: the controls join that bar instead of
 * sitting in a box of their own under it.
 */
export function SharedEditorToolbar({ inline = false }: { inline?: boolean } = {}) {
  const shared = useSharedToolbar();
  if (!shared?.active) return null;
  return (
    <div
      className={
        inline
          ? "contents print:hidden"
          : "sticky top-[var(--editor-toolbar-top,0px)] z-20 rounded-md border border-line bg-surface empty:hidden print:hidden"
      }
      data-testid="shared-toolbar"
    >
      <EditorToolbar
        editor={shared.active.editor}
        onOpenLink={shared.active.openLink}
        inline={inline}
      />
    </div>
  );
}
