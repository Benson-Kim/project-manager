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
import { FoldedNote } from "./sticky-mark";
import {
  STICKY_MARK_WIDTH,
  STICKY_NOTE_WIDTH,
  STICKY_POS_MAX,
  clampPlace,
  stickyLeft,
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
  /** Stays beside what it was made on, so it cannot be dragged away. */
  fixed?: boolean;
  maxLength?: number;
  placeholder?: string;
  heading?: ReactNode;
  footer?: ReactNode;
  /** Folded to a small mark where it was put (ADR-0074 §3.6); opening it leaves the page as is. */
  hidden?: boolean;
  /** Where the folded mark sits, when that is not the middle of the note's top edge. */
  mark?: { x: number; y: number };
  /** Just arrived at by a followed link: drawn so the eye finds it. */
  attention?: boolean;
  /** What the folded mark is called, for those who hear the page. */
  markLabel?: string;
  /** A note being written for the first time has nothing yet to fold away. */
  unhideable?: boolean;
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
  onHide,
}: {
  notes: readonly BoardSticky[];
  readOnly?: boolean;
  focusKey?: string | null;
  onMove: (key: string, x: number, y: number) => void;
  onColor: (key: string, color: StickyColor) => void;
  onText: (key: string, text: string) => void;
  onRemove: (key: string) => void;
  /** Folds a note to its mark, or opens it again. A note not yet saved cannot be folded. */
  onHide?: (key: string, hidden: boolean) => void;
}) {
  const board = useRef<HTMLDivElement>(null);
  const grab = useRef<{
    key: string;
    dx: number;
    dy: number;
    fromX: number;
    fromY: number;
  } | null>(null);
  const [held, setHeld] = useState<BoardSticky["key"] | null>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const atRef = useRef<{ x: number; y: number } | null>(null);

  const startDrag = useCallback(
    (event: ReactPointerEvent, note: BoardSticky) => {
      const rect = board.current?.getBoundingClientRect();
      if (!rect || readOnly) return;
      event.preventDefault();
      // Taken hold of where it is drawn, which a narrow window can move in from where it was put.
      const x = clampPlace(note.x, Math.max(rect.width - STICKY_NOTE_WIDTH, 0));
      grab.current = {
        key: note.key,
        dx: event.clientX - rect.left - x,
        dy: event.clientY - rect.top - note.y,
        fromX: x,
        fromY: note.y,
      };
      atRef.current = { x, y: note.y };
      setAt({ x, y: note.y });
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
      // A press that went nowhere is not a move: saving it would race any other save of the note.
      if (hold && landed && (landed.x !== hold.fromX || landed.y !== hold.fromY))
        onMove(hold.key, landed.x, landed.y);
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
        if (note.hidden) {
          const mark = note.mark ?? {
            x: note.x + (STICKY_NOTE_WIDTH - STICKY_MARK_WIDTH) / 2,
            y: note.y,
          };
          return (
            <FoldedNote
              key={note.key}
              testId={`sticky-note-${note.key}-mark`}
              label={note.markLabel ?? note.text.slice(0, 40)}
              color={note.color}
              x={mark.x}
              y={mark.y}
              left={stickyLeft(mark.x, STICKY_MARK_WIDTH)}
              onOpen={() => onHide?.(note.key, false)}
            />
          );
        }
        const moving = held === note.key && at !== null;
        return (
          <StickyNote
            key={note.key}
            testId={`sticky-note-${note.key}`}
            text={note.text}
            color={note.color}
            x={moving ? at.x : note.x}
            y={moving ? at.y : note.y}
            left={stickyLeft(moving ? at.x : note.x)}
            readOnly={readOnly || note.readOnly}
            maxLength={note.maxLength}
            placeholder={note.placeholder}
            heading={note.heading}
            footer={note.footer}
            autoFocus={focusKey === note.key}
            className={`${moving ? "cursor-grabbing shadow-lg" : ""} ${
              note.attention ? "ring-2 ring-focus ring-offset-2" : ""
            }`}
            onDragStart={note.fixed ? undefined : (event) => startDrag(event, note)}
            onColor={(color) => onColor(note.key, color)}
            onText={(text) => onText(note.key, text)}
            onRemove={() => onRemove(note.key)}
            onHide={
              onHide && !note.readOnly && !note.unhideable
                ? () => onHide(note.key, true)
                : undefined
            }
          />
        );
      })}
    </div>
  );
}
