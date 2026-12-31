"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { actions as actionsMessages, datasheet as datasheetMessages } from "@/lib/messages/common";
import { richText as richTextMessages } from "@/lib/messages/notes";
import { Button } from "../button";
import { AnchoredPanel, Dialog } from "../dialog";
import { useUnloadWarning } from "../form/use-unload-warning";
import { useHeldText } from "../form/held-text";
import { RichTextEditor } from "../rich-text/rich-text-editor";
import { useTypeAhead } from "../rich-text/use-type-ahead";
import { isSaveShortcut } from "@/components/shell/save-work";
import { CLIP_MASK, ClipMark } from "./cell-clamp";
import {
  CELL_CLAMP,
  panelPosition,
  previewText,
  RICH_TEXT_BODY,
  typedRichText,
  type PanelPosition,
} from "./datasheet";
import { useClipped } from "./use-clipped";

type Mode = "closed" | "panel" | "zoom";

/** Clicks and keys inside the editor must not reach the row (open the record, row keys). */
const contain = (event: React.SyntheticEvent) => event.stopPropagation();

/**
 * A rich-text datasheet cell (ADR-0023 amendment, ADR-0025). Closed, it shows
 * its formatted text, a data cell's cut at the line limit. Enter, F2 or a click opens
 * the shared editor in a panel under the cell; Shift+F2 opens the larger
 * editor (Access's Zoom box). Save, Ctrl+Enter or Ctrl+S commits, Esc cancels,
 * and leaving the panel commits, as leaving an Access cell does. Cancel in the
 * larger editor goes back to the panel it was opened from. A failed save
 * keeps the editor open with the text. A `live` cell hands over the text as it
 * is typed, so a button outside reads it on the first press, and Cancel puts the
 * opening text back.
 */
export function RichTextCell({
  value,
  display,
  label,
  header,
  placeholder,
  invalid,
  pending,
  live = false,
  limited = false,
  onCommit,
  onDiscard,
}: {
  /** The stored HTML ("" when empty). */
  value: string;
  /** What the closed cell shows. */
  display: React.ReactNode;
  /** The cell's accessible name. */
  label: string;
  /** The column header, which names the editor. */
  header: string;
  /** Ghost text of an empty cell (the new-entry row). */
  placeholder?: string;
  invalid?: boolean;
  pending?: boolean;
  /** The new-entry draft, which takes every change. */
  live?: boolean;
  /** Cuts the closed cell at the line limit, except when it failed. */
  limited?: boolean;
  /**
   * Takes the HTML and the HTML the edit opened with. Resolves true when it was taken (saved, or
   * kept in the new-entry draft).
   */
  onCommit: (html: string, opened: string) => Promise<boolean>;
  /** The edit was cancelled. */
  onDiscard?: () => void;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const skipClickRef = useRef(false);
  const descriptionId = useId();
  const [mode, setMode] = useState<Mode>("closed");
  const [draft, setDraft] = useState(value);
  // The HTML the edit started from, and what the panel held when the larger editor opened over it.
  const [opened, setOpened] = useState(value);
  const [beforeZoom, setBeforeZoom] = useState<string | null>(null);
  const typeAhead = useTypeAhead();
  useUnloadWarning(!live && mode !== "closed" && draft !== opened);
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState(false);
  useHeldText(refused && mode !== "closed" && draft !== opened);
  const [position, setPosition] = useState<PanelPosition | null>(null);

  const place = useCallback(() => {
    const cell = buttonRef.current?.getBoundingClientRect();
    if (cell) {
      setPosition(panelPosition(cell, { width: window.innerWidth, height: window.innerHeight }));
    }
  }, []);

  // The panel follows its cell while the table or the page scrolls.
  useEffect(() => {
    if (mode !== "panel") return;
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [mode, place]);

  const open = (next: "panel" | "zoom") => {
    if (pending || saving) return;
    setOpened(value);
    setDraft(value);
    setBeforeZoom(null);
    setRefused(false);
    typeAhead.restart();
    if (next === "panel") place();
    setMode(next);
  };

  const enlarge = () => {
    setBeforeZoom(draft);
    typeAhead.restart();
    setMode("zoom");
  };

  const close = () => {
    // The button that opened this editor may be gone with the other one: back to the cell.
    if (mode === "zoom" || beforeZoom !== null) {
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) buttonRef.current?.focus();
      });
    }
    setMode("closed");
  };

  const type = (html: string) => {
    setDraft(html);
    if (live) void onCommit(typedRichText(html), opened);
  };

  const cancel = () => {
    if (mode === "zoom" && beforeZoom !== null) {
      type(beforeZoom);
      typeAhead.restart();
      setMode("closed");
      // After the larger editor has gone, or its closing would dismiss the panel.
      requestAnimationFrame(() => {
        place();
        setMode("panel");
      });
      return;
    }
    if (live) void onCommit(opened, opened);
    onDiscard?.();
    close();
  };

  const commit = async () => {
    if (saving) return;
    if (live || draft === opened) {
      close();
      return;
    }
    setSaving(true);
    const taken = await onCommit(draft, opened);
    setSaving(false);
    setRefused(!taken);
    if (taken) close();
  };

  const onEditorKeyDown = (event: React.KeyboardEvent) => {
    const save =
      (event.key === "Enter" && (event.ctrlKey || event.metaKey)) ||
      isSaveShortcut(event.nativeEvent);
    if (save) {
      event.preventDefault();
      // Keys typed ahead are not in the draft yet, so there is nothing to save.
      if (!typeAhead.waiting) void commit();
    } else if (event.key === "F2" && event.shiftKey && mode === "panel") {
      event.preventDefault();
      enlarge();
    }
  };

  // In the panel the buttons lead and stick to its top: toasts sit at the bottom of the screen.
  const actions = (
    <div
      className={
        mode === "panel"
          ? "sticky top-0 z-10 -mx-3 -mt-3 flex flex-wrap justify-end gap-2 bg-surface p-3"
          : "flex flex-wrap justify-end gap-2"
      }
    >
      {mode === "panel" ? (
        <Button variant="secondary" onClick={enlarge}>
          {datasheetMessages.largerEditor}
        </Button>
      ) : null}
      <Button variant="secondary" onClick={cancel}>
        {actionsMessages.cancel}
      </Button>
      <Button onClick={() => void commit()} pending={saving} data-testid="rich-cell-save">
        {actionsMessages.save}
      </Button>
    </div>
  );

  const preview = previewText(value);
  const hasImage = /<img\b/i.test(value);
  const description = preview || (hasImage ? richTextMessages.imageIndicator : "");
  const editorLabel = datasheetMessages.editCell(header);
  const clamp = limited && !invalid;
  const [boxRef, clipped] = useClipped<HTMLSpanElement>(value, clamp && preview !== "");

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        aria-describedby={description ? descriptionId : undefined}
        aria-haspopup="dialog"
        aria-expanded={mode !== "closed"}
        data-invalid={invalid || undefined}
        aria-busy={pending || saving || undefined}
        data-rich-cell=""
        onClick={(event) => {
          event.stopPropagation();
          if (skipClickRef.current) {
            skipClickRef.current = false;
            return;
          }
          open("panel");
        }}
        onKeyDown={(event) => {
          if (event.key !== "F2") return;
          event.preventDefault();
          open(event.shiftKey ? "zoom" : "panel");
        }}
        className="flex min-h-(--row-h) w-full cursor-text items-center px-2.5 py-1 text-left print:px-3 print:py-2 text-sm text-inherit hover:bg-surface-sunken focus:bg-surface focus:text-ink data-invalid:bg-danger-soft print:min-h-0"
      >
        {preview ? (
          // Inert: links in the text are not separate stops inside the cell's button.
          <span className="relative block w-full min-w-0">
            <span
              ref={boxRef}
              inert
              aria-hidden="true"
              data-clipped={clipped || undefined}
              className={`${RICH_TEXT_BODY} ${clamp ? `${CELL_CLAMP} ${CLIP_MASK}` : ""}`}
            >
              {display}
            </span>
            {clipped ? <ClipMark /> : null}
          </span>
        ) : hasImage ? (
          <span aria-hidden="true" className="text-ink-muted">
            {richTextMessages.imageIndicator}
          </span>
        ) : placeholder ? (
          <span aria-hidden="true" className="text-ink-muted print:hidden">
            {placeholder}
          </span>
        ) : null}
        {description ? (
          <span id={descriptionId} hidden>
            {description.slice(0, 300)}
          </span>
        ) : null}
      </button>

      <span className="contents" onClick={contain} onKeyDown={contain}>
        {mode === "panel" && position ? (
          <AnchoredPanel
            open
            title={editorLabel}
            testId="rich-cell-panel"
            style={{
              left: position.left,
              width: position.width,
              top: position.top,
              bottom: position.bottom,
              maxHeight: position.maxHeight,
            }}
            onEscape={cancel}
            onOutside={(target) => {
              if (target && buttonRef.current?.contains(target)) skipClickRef.current = true;
              void commit();
            }}
          >
            <div className="flex flex-col gap-3" onKeyDown={onEditorKeyDown}>
              {typeAhead.box(editorLabel)}
              {actions}
              <RichTextEditor
                name="rich-cell"
                defaultValue={draft}
                onChange={type}
                label={editorLabel}
                typedAhead={typeAhead.take}
              />
            </div>
          </AnchoredPanel>
        ) : null}
        <Dialog
          open={mode === "zoom"}
          onOpenChange={(next) => {
            if (!next) cancel();
          }}
          title={editorLabel}
          wide
        >
          <div className="flex flex-col gap-3" onKeyDown={onEditorKeyDown}>
            {typeAhead.box(editorLabel)}
            <RichTextEditor
              name="rich-cell"
              defaultValue={draft}
              onChange={type}
              label={editorLabel}
              typedAhead={typeAhead.take}
              height="panel"
              testId="rich-cell-zoom"
            />
            {actions}
          </div>
        </Dialog>
      </span>
    </>
  );
}
