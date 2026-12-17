"use client";

import { useState, type PointerEvent as ReactPointerEvent } from "react";
import { StickyNote as StickyPaper } from "@/components/ui/sticky-note";
import type { StickyColor } from "@/lib/sticky/palette";
import { FoldedNote } from "@/modules/cross-links/components/sticky-mark";
import { STICKY_TEXT_MAX, type StickyNote } from "../../schemas/page-layout";

/**
 * The sticky notes floating over the page sheet (ADR-0084). Their positions are places on the
 * sheet, so a note is where it was left for everyone, at any window size and in print. The note
 * itself is the one the whole app uses. A note can be folded to a small note in its place; a
 * reader who cannot edit the page opens one for themself only.
 */
export function StickyLayer({
  notes,
  readOnly,
  onDragStart,
  onColour,
  onText,
  onRemove,
  onHide,
}: {
  notes: readonly StickyNote[];
  readOnly: boolean;
  onDragStart: (event: ReactPointerEvent, id: string) => void;
  onColour: (id: string, colour: StickyColor) => void;
  onText: (id: string, text: string) => void;
  onRemove: (id: string) => void;
  onHide: (id: string, hidden: boolean) => void;
}) {
  const [opened, setOpened] = useState<readonly string[]>([]);
  return (
    <div
      data-page-canvas-controls=""
      className="pointer-events-none absolute inset-0 z-20 overflow-visible"
    >
      {notes.map((note) =>
        note.hidden && !opened.includes(note.id) ? (
          <FoldedNote
            key={note.id}
            testId={`note-sticky-${note.id}-mark`}
            label={note.text.slice(0, 40)}
            color={note.colour}
            x={note.x}
            y={note.y}
            onOpen={() =>
              readOnly ? setOpened((ids) => [...ids, note.id]) : onHide(note.id, false)
            }
          />
        ) : (
          <StickyPaper
            key={note.id}
            testId={`note-sticky-${note.id}`}
            text={note.text}
            color={note.colour}
            x={note.x}
            y={note.y}
            readOnly={readOnly}
            maxLength={STICKY_TEXT_MAX}
            onDragStart={(event) => onDragStart(event, note.id)}
            onColor={(colour) => onColour(note.id, colour)}
            onText={(text) => onText(note.id, text)}
            onRemove={() => onRemove(note.id)}
            onHide={
              readOnly
                ? note.hidden
                  ? () => setOpened((ids) => ids.filter((id) => id !== note.id))
                  : undefined
                : () => onHide(note.id, true)
            }
          />
        ),
      )}
    </div>
  );
}
