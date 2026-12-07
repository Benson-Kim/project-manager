"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { StickyNote } from "@/components/ui/sticky-note";
import {
  STICKY_NOTE_WIDTH,
  STICKY_POS_MAX,
  clampPlace,
  type StickyColor,
} from "@/lib/sticky/palette";

/**
 * A sticky left on a screen. Its words are its own; what else it carries — the cross-link it
 * stands for, say — is drawn above and below them, so one note serves whatever was put on it.
 */
export interface BoardSticky {
  key: string;
  text: string;
  color: StickyColor;
  x: number;
  y: number;
  readOnly?: boolean;
  maxLength?: number;
  placeholder?: string;
  heading?: ReactNode;
  footer?: ReactNode;
}

/**
 * The stickies left on a screen. One is placed in the page's own area, not the window, so it
 * stays beside whatever it was put against however the window is sized, and it is the same note
 * that the notes page uses.
 */
export function StickyBoard({
  notes,
  readOnly = false,
  focusKey = null,
  onMove,
  onColor,
  onText,
  onRemove,
}: {
  notes: readonly BoardSticky[];
  readOnly?: boolean;
  focusKey?: string | null;
  onMove: (key: string, x: number, y: number) => void;
  onColor: (key: string, color: StickyColor) => void;
  onText: (key: string, text: string) => void;
  onRemove: (key: string) => void;
}) {
  const board = useRef<HTMLDivElement>(null);
  const grab = useRef<{ key: string; dx: number; dy: number } | null>(null);
  const [held, setHeld] = useState<BoardSticky["key"] | null>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const atRef = useRef<{ x: number; y: number } | null>(null);

  const startDrag = useCallback(
    (event: ReactPointerEvent, note: BoardSticky) => {
      const rect = board.current?.getBoundingClientRect();
      if (!rect || readOnly) return;
      event.preventDefault();
      grab.current = {
        key: note.key,
        dx: event.clientX - rect.left - note.x,
        dy: event.clientY - rect.top - note.y,
      };
      atRef.current = { x: note.x, y: note.y };
      setAt({ x: note.x, y: note.y });
      setHeld(note.key);
    },
    [readOnly],
  );

  useEffect(() => {
    if (!held) return;
    function move(event: PointerEvent) {
      const rect = board.current?.getBoundingClientRect();
      const hold = grab.current;
      if (!rect || !hold) return;
      const next = {
        x: clampPlace(
          event.clientX - rect.left - hold.dx,
          Math.max(rect.width - STICKY_NOTE_WIDTH, 0),
        ),
        y: clampPlace(event.clientY - rect.top - hold.dy, STICKY_POS_MAX),
      };
      atRef.current = next;
      setAt(next);
    }
    function drop() {
      const hold = grab.current;
      const landed = atRef.current;
      grab.current = null;
      atRef.current = null;
      setHeld(null);
      setAt(null);
      if (hold && landed) onMove(hold.key, landed.x, landed.y);
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", drop);
    window.addEventListener("pointercancel", drop);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", drop);
      window.removeEventListener("pointercancel", drop);
    };
  }, [held, onMove]);

  if (notes.length === 0) return null;

  return (
    <div
      ref={board}
      data-testid="sticky-board"
      className="pointer-events-none absolute inset-0 z-30 overflow-visible print:hidden"
    >
      {notes.map((note) => {
        const moving = held === note.key && at !== null;
        return (
          <StickyNote
            key={note.key}
            testId={`sticky-note-${note.key}`}
            text={note.text}
            color={note.color}
            x={moving ? at.x : note.x}
            y={moving ? at.y : note.y}
            readOnly={readOnly || note.readOnly}
            maxLength={note.maxLength}
            placeholder={note.placeholder}
            heading={note.heading}
            footer={note.footer}
            autoFocus={focusKey === note.key}
            className={moving ? "cursor-grabbing shadow-lg" : ""}
            onDragStart={(event) => startDrag(event, note)}
            onColor={(color) => onColor(note.key, color)}
            onText={(text) => onText(note.key, text)}
            onRemove={() => onRemove(note.key)}
          />
        );
      })}
    </div>
  );
}
