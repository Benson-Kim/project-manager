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
 * The first box to appear is bound straight away, so the strip is live before
 * anything is clicked. Every box keeps its own keyboard shortcuts, so nothing
 * here is the only way to reach a format.
 */

interface BoundEditor {
  editor: Editor;
  openLink: () => void;
}

interface SharedToolbar {
  active: BoundEditor | null;
  bind: (bound: BoundEditor) => void;
  release: (editor: Editor) => void;
}

const SharedToolbarContext = createContext<SharedToolbar | null>(null);

export function useSharedToolbar(): SharedToolbar | null {
  return useContext(SharedToolbarContext);
}

export function SharedToolbarScope({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<BoundEditor | null>(null);

  const bind = useCallback((bound: BoundEditor) => {
    setActive((current) => (current?.editor === bound.editor ? current : bound));
  }, []);

  const release = useCallback((editor: Editor) => {
    setActive((current) => (current?.editor === editor ? null : current));
  }, []);

  const value = useMemo<SharedToolbar>(() => ({ active, bind, release }), [active, bind, release]);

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
          : "sticky top-[var(--editor-toolbar-top,0px)] z-20 rounded-md border border-line bg-surface print:hidden"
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
