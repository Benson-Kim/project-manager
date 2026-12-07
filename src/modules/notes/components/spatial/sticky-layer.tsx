"use client";

import type { PointerEvent as ReactPointerEvent } from "react";
import { messages } from "@/lib/messages";
import { STICKY_COLOURS, type StickyColour, type StickyNote } from "../../schemas/page-layout";

const M = messages.notes;

const SURFACE: Record<StickyColour, string> = {
  amber:
    "bg-amber-50/95 dark:bg-amber-950/90 border-amber-200/90 dark:border-amber-700/60 text-amber-950 dark:text-amber-100",
  indigo:
    "bg-indigo-50/95 dark:bg-indigo-950/90 border-indigo-200/90 dark:border-indigo-700/60 text-indigo-950 dark:text-indigo-100",
  mint: "bg-emerald-50/95 dark:bg-emerald-950/90 border-emerald-200/90 dark:border-emerald-700/60 text-emerald-950 dark:text-emerald-100",
  rose: "bg-rose-50/95 dark:bg-rose-950/90 border-rose-200/90 dark:border-rose-700/60 text-rose-950 dark:text-rose-100",
};

const DOT: Record<StickyColour, string> = {
  amber: "bg-amber-400",
  indigo: "bg-indigo-400",
  mint: "bg-emerald-400",
  rose: "bg-rose-400",
};

/**
 * The sticky notes floating over the page sheet (ADR-0084). Their positions are places on the
 * sheet, so a note is where it was left for everyone, at any window size and in print.
 */
export function StickyLayer({
  notes,
  readOnly,
  onDragStart,
  onColour,
  onText,
  onRemove,
}: {
  notes: readonly StickyNote[];
  readOnly: boolean;
  onDragStart: (event: ReactPointerEvent, id: string) => void;
  onColour: (id: string, colour: StickyColour) => void;
  onText: (id: string, text: string) => void;
  onRemove: (id: string) => void;
}) {
  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-visible">
      {notes.map((note) => (
        <div
          key={note.id}
          style={{ left: `${note.x}px`, top: `${note.y}px` }}
          className={`nsw-pop pointer-events-auto absolute w-48 space-y-1.5 rounded-xl border p-2.5 shadow-md backdrop-blur-sm ${SURFACE[note.colour]}`}
        >
          <div
            onPointerDown={readOnly ? undefined : (event) => onDragStart(event, note.id)}
            className="flex cursor-grab items-center justify-between select-none"
          >
            <div className="flex items-center gap-1">
              {STICKY_COLOURS.map((colour) => (
                <button
                  key={colour}
                  type="button"
                  disabled={readOnly}
                  onClick={(event) => {
                    event.stopPropagation();
                    onColour(note.id, colour);
                  }}
                  aria-label={M.stickyColour}
                  className={`nsw-plain-focus h-2.5 w-2.5 rounded-full ${DOT[colour]} ${
                    note.colour === colour ? "ring-1 ring-slate-700" : ""
                  }`}
                />
              ))}
            </div>
            {readOnly ? null : (
              <button
                type="button"
                onClick={() => onRemove(note.id)}
                aria-label={M.deleteSticky}
                className="nsw-plain-focus text-xs leading-none opacity-50 hover:opacity-100"
              >
                ×
              </button>
            )}
          </div>
          <div
            contentEditable={!readOnly}
            suppressContentEditableWarning
            onBlur={(event) => onText(note.id, event.currentTarget.textContent?.trim() ?? "")}
            data-placeholder={M.stickyPlaceholder}
            className="nsw-plain-focus min-h-[36px] text-xs leading-relaxed focus:outline-none"
          >
            {note.text}
          </div>
        </div>
      ))}
    </div>
  );
}
