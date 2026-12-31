"use client";

import { useCallback, useRef } from "react";
import { NotePopover } from "@/components/ui/note-popover";
import { keyDeliverables as keyDeliverablesMessages } from "@/lib/messages/wbs";
import { MAX_NOTE_LENGTH } from "../schemas/key-deliverable";
import { storedNote, type OpenedNote } from "../schemas/wbs";

const W = keyDeliverablesMessages.wbs;

/** React events bubble through the note's portal: a press or key in it must not drag, rename or
 *  open the menu of the box around it. */
export function keepInside(event: React.SyntheticEvent) {
  event.stopPropagation();
}

export function PaperclipIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="size-3.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M10.5 4.5l-5 5a1.8 1.8 0 002.6 2.6l5-5a3.2 3.2 0 00-4.5-4.5l-5.2 5.2a4.5 4.5 0 006.4 6.4l4-4" />
    </svg>
  );
}

/**
 * The paperclip on a box (ADR-0052): it means the item has a note, so it shows only then. With
 * `offerAdd` (the details panel), someone who may write one gets an "Add note" button instead.
 * Others read the note without editing it.
 */
export function BoxNote({
  id,
  code,
  note,
  rowVer,
  offerAdd,
  canEdit,
  tabbable,
  onSave,
  testId = `wbs-note-${id}`,
}: {
  id: number;
  code: string;
  note: string | null;
  rowVer: number;
  offerAdd: boolean;
  canEdit: boolean;
  tabbable: boolean;
  onSave: (text: string, opened: OpenedNote) => Promise<boolean>;
  testId?: string;
}) {
  const opened = useRef<OpenedNote>({ note, rowVer });
  const taken = useCallback(
    (value: string | null) => {
      opened.current = { note: value, rowVer };
    },
    [rowVer],
  );
  const save = async (text: string) => {
    const stored = await onSave(text, opened.current);
    if (stored) opened.current = { ...opened.current, note: storedNote(text) };
    return stored;
  };
  if (!note && !(offerAdd && canEdit)) return null;
  return (
    <span
      className="contents"
      onPointerDown={keepInside}
      onDoubleClick={keepInside}
      onContextMenu={keepInside}
      onKeyDown={keepInside}
    >
      <NotePopover
        label={note ? W.note.of(code) : W.note.add(code)}
        value={note}
        maxLength={MAX_NOTE_LENGTH}
        onSave={save}
        onTaken={taken}
        readOnly={!canEdit}
        tabIndex={tabbable ? 0 : -1}
        testId={testId}
        triggerClassName={`-my-0.5 flex h-6 shrink-0 cursor-pointer items-center justify-center rounded-sm hover:bg-surface-raised focus-visible:outline-2 focus-visible:outline-coral ${
          note ? "w-6 text-ink" : "px-1.5 text-xs font-medium text-ink-muted print:hidden"
        }`}
      >
        {note ? <PaperclipIcon /> : W.note.addShort}
      </NotePopover>
    </span>
  );
}
