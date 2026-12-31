"use client";

import { useEffect, useRef, useState } from "react";
import { useHeldText } from "@/components/ui/form/held-text";
import { useUnloadWarning } from "@/components/ui/form/use-unload-warning";
import type { Followed } from "@/lib/edit-row-version";
import { draftFrom, draftRefused, draftSent, draftServed, draftToSend } from "./draft-state";

export interface DraftInputProps extends Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  "value" | "defaultValue" | "onChange"
> {
  value: string;
  /** The version `value` is stored under. */
  rowVer: number;
  /**
   * Called on Enter, on Tab after typing, and on leaving the field, when the text changed, with what
   * the typing started from. Resolving false keeps the text in the field.
   */
  onCommit: (next: string, opened: Followed<number, string>) => void | Promise<boolean>;
  /** Tab or Shift+Tab pressed after typing (or while `typing`); true when it was used. */
  onTypedTab?: (shift: boolean) => boolean;
  /** Treat the field as being typed in, though nothing was typed since it got focus. */
  typing?: boolean;
  /** Enter or Escape: the user is done with the field. */
  onSettle?: () => void;
  /**
   * Hand back a changed copy when the field is removed while it has focus. Removing a focused
   * field fires no blur, so without this the typing is lost.
   */
  commitOnUnmount?: boolean;
}

/**
 * A text, date or number field that edits a copy of its value and hands the
 * result back once the user is done with it, so a half-typed date or name is
 * never saved. A new value from outside replaces the copy unless the field has
 * focus or holds refused text; Escape puts the value back. A field left without typing hands back
 * nothing, so it cannot put an old value over one that arrived meanwhile.
 */
export function DraftInput({
  value,
  rowVer,
  onCommit,
  onTypedTab,
  typing = false,
  onSettle,
  onFocus,
  onBlur,
  onKeyDown,
  commitOnUnmount = false,
  ...rest
}: DraftInputProps) {
  const [box, setBox] = useState(() => draftFrom(value, rowVer));
  const [shown, setShown] = useState(value);
  const [focused, setFocused] = useState(false);
  const [typed, setTyped] = useState(false);
  const edited = useRef(false);
  const sends = useRef(0);
  const { draft } = box;
  const holding = box.refused && draft !== value;
  useHeldText(holding);
  useUnloadWarning(holding);
  const latest = useRef({ box, value, focused, onCommit });
  useEffect(() => {
    latest.current = { box, value, focused, onCommit };
  });
  useEffect(() => {
    if (!commitOnUnmount) return;
    return () => {
      const last = latest.current;
      if (last.focused && edited.current && last.box.draft !== last.value) {
        void last.onCommit(last.box.draft, last.box.opened);
      }
    };
  }, [commitOnUnmount]);
  if (value !== shown) {
    setShown(value);
    setBox(draftServed(box, value, rowVer, focused));
  }

  function retake() {
    setBox(draftFrom(value, rowVer));
  }

  function commit(asked: boolean) {
    if (!draftToSend(box, value, edited.current, asked)) {
      if (box.refused && draft === value) retake();
      return;
    }
    edited.current = false;
    const from = box.opened;
    const mine = ++sends.current;
    setBox(draftSent(box));
    void Promise.resolve(onCommit(draft, from)).then((saved) => {
      if (saved !== false || mine !== sends.current) return;
      setBox((current) => draftRefused(current, draft, from, edited.current));
    });
  }

  return (
    <input
      {...rest}
      value={draft}
      onChange={(event) => {
        setBox({ ...box, draft: event.target.value });
        setTyped(true);
        edited.current = true;
      }}
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        setTyped(false);
        commit(false);
        edited.current = false;
        if (!box.refused) retake();
        onBlur?.(event);
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented || rest.readOnly) return;
        if (event.key === "Enter") {
          event.preventDefault();
          setTyped(false);
          commit(true);
          onSettle?.();
        } else if (event.key === "Escape") {
          edited.current = false;
          if (draft === value && !box.refused) return;
          event.preventDefault();
          sends.current++;
          retake();
          setTyped(false);
          onSettle?.();
        } else if (event.key === "Tab" && (typed || typing) && onTypedTab) {
          commit(true);
          if (onTypedTab(event.shiftKey)) event.preventDefault();
        }
      }}
    />
  );
}
