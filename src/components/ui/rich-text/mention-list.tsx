"use client";

import type { Editor } from "@tiptap/react";
import { useMemo } from "react";
import { mentions as mentionsMessages } from "@/lib/messages/notes";
import {
  insertMention,
  matchPeople,
  type MentionPerson,
  type MentionQuery,
} from "./mention-extensions";

const M = mentionsMessages;

/**
 * The list `@` opens, at the caret. The arrow keys and Enter are handled inside
 * the editor, so the text never loses focus and what is typed keeps narrowing
 * the list; a click picks the same way. It offers only the people it is given.
 */
export function MentionList({
  editor,
  query,
  people,
  onClose,
}: {
  editor: Editor;
  query: MentionQuery;
  people: readonly MentionPerson[];
  onClose: () => void;
}) {
  const found = matchPeople(people, query.query);
  // Measured, not stored: the caret is where the editor says it is right now,
  // and the list is drawn beside it in the same pass.
  const at = useMemo(() => {
    try {
      const parent = editor.view.dom.offsetParent ?? editor.view.dom;
      const box = parent.getBoundingClientRect();
      const caret = editor.view.coordsAtPos(query.from);
      return { left: caret.left - box.left, top: caret.bottom - box.top + 4 };
    } catch {
      return null;
    }
  }, [editor, query.from]);

  if (found.length === 0 || !at) return null;

  return (
    <div
      role="listbox"
      aria-label={M.hint}
      data-testid="mention-list"
      style={{ left: at.left, top: at.top }}
      className="absolute z-(--z-dropdown) max-h-60 w-64 overflow-y-auto rounded-md border border-line bg-surface py-1 shadow-md"
    >
      {found.map((person, index) => (
        <button
          key={`${person.id}-${person.label}`}
          type="button"
          role="option"
          aria-selected={index === query.index}
          data-testid="mention-option"
          onMouseDown={(event) => {
            event.preventDefault();
            insertMention(editor.view, query, person);
            onClose();
          }}
          className={`block w-full truncate px-3 py-2 text-left text-sm ${
            index === query.index
              ? "bg-accent-soft text-ink"
              : "text-ink-muted hover:bg-surface-soft"
          }`}
        >
          {person.label}
        </button>
      ))}
    </div>
  );
}
