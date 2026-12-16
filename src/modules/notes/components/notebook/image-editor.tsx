"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { buttonClass } from "@/components/ui/button-styles";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog } from "@/components/ui/dialog";
import {
  MarkupMenu,
  MarkupSurface,
  MarkupTools,
  useMarkupBoard,
} from "@/components/ui/markup/markup-board";
import {
  changesPicture,
  drawPicture,
  EMPTY_MARKUP,
  exportSize,
  hasRedaction,
  turnedSize,
  type Size,
} from "@/lib/markup/markup";
import { actions as actionsMessages, errors as errorsMessages } from "@/lib/messages/common";
import { markup as markupMessages } from "@/lib/messages/diagrams";
import type { ImageMarkup, PageImage } from "../../schemas/page-layout";
import { noteFileIdOf } from "../../notebook/picture-files";
import { uploadNoteImage } from "../../notebook/upload-image";

const T = markupMessages;

/** What the editor hands back: the picture's new addresses and marks, and files to tidy away. */
export interface PictureEdit {
  src: string;
  originalSrc: string | null;
  markup: ImageMarkup | null;
  /** Note attachments this edit may have left unused; removed once the page is saved. */
  purge: number[];
}

/**
 * The picture editor (ADR-0087): marks a note's picture up for a review, a snag list or a
 * how-to — the shape gallery's shapes and lines, pen and highlighter, text, numbered steps — hides
 * what must not be shared, and turns or mirrors a photo. Saving draws a new copy; the original is
 * kept beside it so the marks stay editable, except when something is redacted. The tools, the
 * pointer and the keys are the marking-up board's, shared with drawings in text (ADR-0088).
 */
export function ImageEditor({
  image,
  noteId,
  onClose,
  onSaved,
}: {
  image: PageImage;
  noteId: number;
  onClose: () => void;
  onSaved: (edit: PictureEdit) => void;
}) {
  const baseSrc = image.originalSrc ?? image.src;
  const name = image.title || image.caption || T.untitled;
  const [source, setSource] = useState<HTMLImageElement | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [markup, setMarkup] = useState<ImageMarkup>(
    image.originalSrc && image.markup ? image.markup : EMPTY_MARKUP,
  );
  const [past, setPast] = useState<ImageMarkup[]>([]);
  const [future, setFuture] = useState<ImageMarkup[]>([]);
  const [display, setDisplay] = useState<Size | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmRedact, setConfirmRedact] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  /** The editor's body, once it is there: the right-click menu is put in it, inside the dialog. */
  const [menuHost, setMenuHost] = useState<HTMLDivElement | null>(null);
  const attachRoot = useCallback((element: HTMLDivElement | null) => {
    rootRef.current = element;
    setMenuHost(element);
  }, []);

  useEffect(() => {
    const img = new Image();
    img.onload = () => setSource(img);
    img.onerror = () => setLoadFailed(true);
    img.src = baseSrc;
  }, [baseSrc]);

  const natural: Size | null = source
    ? { width: source.naturalWidth, height: source.naturalHeight }
    : null;
  const turned = natural ? turnedSize(natural, markup.rotation) : null;

  // The canvas fits the stage, the whole picture in view, and follows the window.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage || !turned) return;
    const fit = () => {
      const room = { width: stage.clientWidth - 32, height: stage.clientHeight - 32 };
      const scale = Math.min(room.width / turned.width, room.height / turned.height, 2);
      setDisplay({
        width: Math.max(1, Math.floor(turned.width * scale)),
        height: Math.max(1, Math.floor(turned.height * scale)),
      });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [turned?.width, turned?.height]); // eslint-disable-line react-hooks/exhaustive-deps

  /** A change made: kept for undo. */
  const commit = (next: ImageMarkup) => {
    setPast((p) => [...p.slice(-49), markup]);
    setFuture([]);
    setMarkup(next);
  };

  const savingRef = useRef(false);
  const save = async (confirmed = false) => {
    if (savingRef.current || !source || !natural) return;
    if (hasRedaction(markup) && !confirmed) {
      setConfirmRedact(true);
      return;
    }
    setConfirmRedact(false);
    const oldId = noteFileIdOf(image.src);
    const baseId = noteFileIdOf(baseSrc);
    // Nothing left on the picture: back to the original, the marked-up copy tidied away.
    if (!changesPicture(markup)) {
      if (image.originalSrc)
        onSaved({
          src: image.originalSrc,
          originalSrc: null,
          markup: null,
          purge: oldId ? [oldId] : [],
        });
      onClose();
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const size = exportSize(turnedSize(natural, markup.rotation));
      const canvas = document.createElement("canvas");
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        setError(errorsMessages.INTERNAL);
        return;
      }
      drawPicture(ctx, source, natural, markup, size);
      // Lines stay sharp in a PNG; a large photo goes as a JPEG so the page stays light.
      const photo = size.width * size.height > 2_000_000;
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, photo ? "image/jpeg" : "image/png", 0.92),
      );
      if (!blob) {
        setError(errorsMessages.INTERNAL);
        return;
      }
      const fileBase =
        (image.title || "picture")
          .replace(/[^\w\- ]+/g, "")
          .trim()
          .slice(0, 60) || "picture";
      const uploaded = await uploadNoteImage(
        noteId,
        `${fileBase}-marked.${photo ? "jpg" : "png"}`,
        blob,
      );
      if (!uploaded.ok) {
        setError(uploaded.message);
        return;
      }
      const newId = noteFileIdOf(uploaded.src);
      const redacted = hasRedaction(markup);
      const purge = [
        ...(oldId && image.src !== baseSrc ? [oldId] : []),
        ...(redacted && baseId ? [baseId] : []),
        ...(newId ? [newId] : []),
      ];
      onSaved(
        redacted
          ? { src: uploaded.src, originalSrc: null, markup: null, purge }
          : { src: uploaded.src, originalSrc: baseSrc, markup, purge },
      );
      onClose();
    } catch {
      setError(errorsMessages.INTERNAL);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const board = useMarkupBoard({
    markup,
    onCommit: commit,
    onUndo: () => {
      const previous = past.at(-1);
      if (!previous) return;
      setPast((p) => p.slice(0, -1));
      setFuture((f) => [markup, ...f]);
      setMarkup(previous);
    },
    onRedo: () => {
      const next = future[0];
      if (!next) return;
      setFuture((f) => f.slice(1));
      setPast((p) => [...p, markup]);
      setMarkup(next);
    },
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    display,
    paint: (ctx, shown, out) => {
      if (source && natural) drawPicture(ctx, source, natural, shown, out);
    },
    picture: true,
    defaultTool: "line",
    defaultColour: "red",
    onSave: () => void save(),
  });

  // The picture takes the keys as soon as it is there, so the shortcuts work at once (not the
  // dialog's Close button, where Radix puts focus).
  const ready = Boolean(source && display);
  const { focusCanvas } = board;
  useEffect(() => {
    if (ready) focusCanvas();
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * The keys work anywhere in the editor's window, the title bar's close button too; not in
   * another dialog over it (the gallery, the redaction question), nor while that asks.
   */
  const onKeyDown = (event: KeyboardEvent) => {
    if (confirmRedact) return;
    const root = rootRef.current;
    const target = event.target as HTMLElement;
    const editor = root?.closest('[role="dialog"]');
    if (!root || !editor) return;
    if (target !== document.body && target.closest('[role="dialog"]') !== editor) return;
    board.handleKey(event);
  };

  // On the document, not the editor's box: Radix puts focus on the dialog's close button when it
  // opens, which sits outside that box, and the keys must work from there too.
  const keyHandler = useRef(onKeyDown);
  useLayoutEffect(() => {
    keyHandler.current = onKeyDown;
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keyHandler.current(event);
    document.addEventListener("keydown", listener, true);
    return () => document.removeEventListener("keydown", listener, true);
  }, []);

  return (
    <Dialog
      open
      onOpenChange={(open) => (open ? null : onClose())}
      onEscapeKeyDown={(event) => {
        if (board.escape()) event.preventDefault();
      }}
      title={T.title(name)}
      full
    >
      <div ref={attachRoot} className="flex min-h-0 flex-1 flex-col">
        <MarkupTools board={board} className="border-b border-line px-3 py-2" />

        <div
          ref={stageRef}
          className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-surface-sunken"
        >
          {loadFailed ? (
            <p role="alert" className="text-sm text-danger">
              {T.loadFailed}
            </p>
          ) : !source || !display ? (
            <p className="text-sm text-ink-muted">{T.loading}</p>
          ) : (
            <MarkupSurface board={board} label={T.canvas(name)} className="shadow-md" />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2">
          {image.originalSrc ? (
            <button
              type="button"
              data-testid="markup-revert"
              onClick={() => board.turn(EMPTY_MARKUP)}
              className={buttonClass("ghost", "compact")}
            >
              {T.revert}
            </button>
          ) : null}
          {error ? (
            <p role="alert" className="text-xs text-danger">
              {error}
            </p>
          ) : null}
          <div className="ml-auto flex items-center gap-2">
            <Button type="button" variant="secondary" size="compact" onClick={onClose}>
              {actionsMessages.cancel}
            </Button>
            <Button
              type="button"
              size="compact"
              pending={saving}
              disabled={!source}
              data-testid="markup-save"
              aria-keyshortcuts="Control+S"
              onClick={() => void save()}
            >
              {saving ? T.saving : T.save}
            </Button>
          </div>
        </div>
      </div>

      <MarkupMenu board={board} surfaceLabel={T.menu.picture} container={menuHost} />

      <ConfirmDialog
        open={confirmRedact}
        onOpenChange={setConfirmRedact}
        title={T.redactTitle}
        body={T.redactBody}
        confirmLabel={T.redactConfirm}
        onConfirm={() => void save(true)}
      />
    </Dialog>
  );
}
