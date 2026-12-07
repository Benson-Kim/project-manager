"use client";

import type { PointerEvent as ReactPointerEvent } from "react";
import { StickyNote as StickyPaper } from "@/components/ui/sticky-note";
import type { StickyColor } from "@/lib/sticky/palette";
import { STICKY_TEXT_MAX, type StickyNote } from "../../schemas/page-layout";

/**
 * The sticky notes floating over the page sheet (ADR-0084). Their positions are places on the
 * sheet, so a note is where it was left for everyone, at any window size and in print. The note
 * itself is the one the whole app uses.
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
  onColour: (id: string, colour: StickyColor) => void;
  onText: (id: string, text: string) => void;
  onRemove: (id: string) => void;
}) {
  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-visible">
      {notes.map((note) => (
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
        />
      ))}
    </div>
  );
}
