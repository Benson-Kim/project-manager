"use client";

import { useEffect, useRef, useState } from "react";
import { feedback as feedbackMessages } from "@/lib/messages/common";
import { STICKY_COLOR_STYLES } from "@/lib/sticky/palette";
import { SaveDot } from "./save-dot";
import { AnchoredPanel } from "./dialog";
import { panelPosition, type PanelPosition } from "./data-view/datasheet";

export type NoteSaveState = "idle" | "pending" | "saving" | "saved" | "failed";

const AUTOSAVE_MS = 800;
const NOTE_SIZE = { minWidth: 320, minBelow: 220 };

/**
 * A sticky note behind a button, on the app's own note paper. It is clipped to the thing it
 * belongs to rather than placed on the page, so it travels with that thing. Typing saves on its
 * own after a pause and on close; one save runs at a time and the latest text always wins. A refused save keeps
 * the text in the note with a retry, so nothing typed is lost.
 * `onSave` resolves true once the text is stored. `readOnly` shows the note without editing it.
 */
export function NotePopover({
  label,
  value,
  maxLength,
  onSave,
  onTaken,
  disabled = false,
  readOnly = false,
  tabIndex,
  testId,
  triggerClassName = "",
  children,
}: {
  label: string;
  value: string | null;
  maxLength: number;
  onSave: (text: string) => Promise<boolean>;
  /** The note took a newer stored value into its box: the next save starts from that one. */
  onTaken?: (value: string | null) => void;
  disabled?: boolean;
  readOnly?: boolean;
  tabIndex?: number;
  testId?: string;
  triggerClassName?: string;
  children: React.ReactNode;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState<PanelPosition | null>(null);
  const [draft, setDraft] = useState(value ?? "");
  const [state, setState] = useState<NoteSaveState>("idle");
  const latest = useRef(value ?? "");
  const saved = useRef(value ?? "");
  const syncedProp = useRef(value);
  const busy = useRef(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (position || latest.current !== saved.current) return;
    if (value === syncedProp.current) return;
    syncedProp.current = value;
    latest.current = value ?? "";
    saved.current = value ?? "";
    setDraft(value ?? "");
    onTaken?.(value);
  }, [value, position, onTaken]);

  const flushRef = useRef<() => Promise<void>>(async () => undefined);

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      if (latest.current !== saved.current) void flushRef.current();
    },
    [],
  );

  async function flush() {
    window.clearTimeout(timer.current);
    if (busy.current) return;
    busy.current = true;
    try {
      while (latest.current !== saved.current) {
        const text = latest.current;
        setState("saving");
        let ok = false;
        try {
          ok = await onSave(text);
        } catch {
          ok = false;
        }
        if (!ok) {
          setState("failed");
          return;
        }
        saved.current = text;
        setState("saved");
      }
    } finally {
      busy.current = false;
    }
  }
  useEffect(() => {
    flushRef.current = flush;
  });

  function edit(text: string) {
    if (readOnly) return;
    latest.current = text;
    setDraft(text);
    setState(text === saved.current ? "saved" : "pending");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), AUTOSAVE_MS);
  }

  function discard() {
    window.clearTimeout(timer.current);
    syncedProp.current = value;
    latest.current = value ?? "";
    saved.current = value ?? "";
    setDraft(value ?? "");
    setState("idle");
    onTaken?.(value);
  }

  function open() {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPosition(
      panelPosition(rect, { width: window.innerWidth, height: window.innerHeight }, NOTE_SIZE),
    );
  }

  function close() {
    setPosition(null);
    void flush();
  }

  // The panel's own focus return does not reach a trigger inside a WBS box, so Escape hands it back.
  function dismiss() {
    close();
    buttonRef.current?.focus();
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        aria-expanded={position !== null}
        title={label}
        tabIndex={tabIndex}
        data-testid={testId}
        disabled={disabled}
        onClick={() => (position ? close() : open())}
        className={`relative ${triggerClassName}`}
      >
        {children}
        {state === "failed" ? (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-danger"
          />
        ) : null}
      </button>
      {position ? (
        <AnchoredPanel
          open
          title={label}
          style={{ ...position }}
          testId={testId ? `${testId}-panel` : undefined}
          onEscape={dismiss}
          onOutside={(target) => {
            if (target && buttonRef.current?.contains(target)) return;
            close();
          }}
        >
          <textarea
            aria-label={label}
            value={draft}
            maxLength={maxLength}
            readOnly={readOnly}
            onChange={(event) => edit(event.target.value)}
            rows={8}
            autoFocus
            className={`w-full resize-y rounded-md border p-3 text-sm focus-visible:outline-2 focus-visible:outline-coral ${STICKY_COLOR_STYLES.yellow.paperClass}`}
          />
          <p className="flex min-h-6 items-center gap-2 text-xs text-ink-muted">
            <SaveDot
              pending={state === "pending" || state === "saving"}
              label={feedbackMessages.savingState}
              testId={testId ? `${testId}-save` : undefined}
              status={state}
            />
            {state === "failed" ? (
              <>
                <span role="alert" className="text-danger">
                  {feedbackMessages.notSaved}
                </span>
                <button
                  type="button"
                  onClick={() => void flush()}
                  className="rounded-sm text-accent hover:text-accent-strong"
                >
                  {feedbackMessages.retry}
                </button>
                <button
                  type="button"
                  onClick={discard}
                  className="rounded-sm text-accent hover:text-accent-strong"
                >
                  {feedbackMessages.discard}
                </button>
              </>
            ) : null}
          </p>
        </AnchoredPanel>
      ) : null}
    </>
  );
}
