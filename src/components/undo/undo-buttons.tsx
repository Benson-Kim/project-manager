"use client";

import { UndoIcon } from "@/components/ui/action-icons";
import { pageHistory as pageHistoryMessages } from "@/lib/messages/common";
import { usePageHistory } from "./page-history";

const H = pageHistoryMessages;

const buttonClass =
  "flex min-h-control min-w-control items-center justify-center rounded-md text-ink-muted hover:bg-surface-sunken disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent";

/** The page's Undo and Redo, in the header of every page; each names the change it takes. */
export function UndoButtons() {
  const { undoLabel, redoLabel, busy, run } = usePageHistory();
  const undoTip = undoLabel ? `${H.undoWhat(undoLabel)} (${H.shortcutUndo})` : H.nothingToUndo;
  const redoTip = redoLabel ? `${H.redoWhat(redoLabel)} (${H.shortcutRedo})` : H.nothingToRedo;
  return (
    <div
      className={`flex items-center ${undoLabel || redoLabel ? "" : "max-sm:hidden"}`}
      role="group"
      aria-label={`${H.undo} / ${H.redo}`}
    >
      <button
        type="button"
        className={buttonClass}
        aria-label={H.undo}
        title={undoTip}
        data-testid="page-undo"
        disabled={!undoLabel || busy}
        onClick={() => void run("undo")}
      >
        <UndoIcon />
      </button>
      <button
        type="button"
        className={buttonClass}
        aria-label={H.redo}
        title={redoTip}
        data-testid="page-redo"
        disabled={!redoLabel || busy}
        onClick={() => void run("redo")}
      >
        <UndoIcon redo />
      </button>
    </div>
  );
}
