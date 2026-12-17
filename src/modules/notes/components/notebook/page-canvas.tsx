"use client";

import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { buttonClass } from "@/components/ui/button-styles";
import {
  markId,
  MarkupMenu,
  MarkupSurface,
  MarkupTools,
  useMarkupBoard,
  type StorePicture,
} from "@/components/ui/markup/markup-board";
import type { PageCanvasTarget } from "@/components/ui/markup/page-canvas-context";
import { SvgTree } from "@/components/ui/markup/svg-tree";
import { MenuButton } from "@/components/ui/menu";
import { copyMarks } from "@/lib/markup/arrange";
import { drawingSvg, drawingWords } from "@/lib/markup/drawing";
import { mapPoints, type Size } from "@/lib/markup/markup";
import { marksBottom, PAGE_COLUMN } from "@/lib/markup/page-marks";
import { PAGE_CANVAS_UNIT, type ImageMarkup, type MarkupShape } from "@/lib/markup/schema";
import { markup as T } from "@/lib/messages/diagrams";
import { notes as M } from "@/lib/messages/notes";

/**
 * The page as one canvas (ADR-0095): shapes, lines and pictures sit on the page itself, anywhere
 * on the sheet, over and beside the words. It is the marking-up board drawings and picture markup
 * use. The words keep the pointer everywhere but on a mark, so writing and drawing need no
 * switch; with a tool in hand the whole sheet takes it.
 */

/** The sheet as laid out: its size, where the writing starts on it, and the marks' scale. */
interface Geometry {
  width: number;
  height: number;
  left: number;
  top: number;
  scale: number;
}

export interface PageCanvasHandle extends Pick<PageCanvasTarget, "pick" | "lift"> {
  /** A stored picture, under the writing. */
  addPicture: (src: string, alt: string) => void;
  /** A stored picture where it is now (a box on screen); false when it could not be placed. */
  addPictureAt: (src: string, alt: string, at: DOMRect) => boolean;
}

const HISTORY_MAX = 100;
/** The room left under the lowest mark, in pixels. */
const ROOM = 24;

/** How far down the writing goes on screen, past its last words or picture. */
function writingBottom(body: HTMLElement): number {
  let bottom = body.getBoundingClientRect().top;
  for (const text of body.querySelectorAll<HTMLElement>(".ProseMirror"))
    for (const child of Array.from(text.children).reverse())
      if (child.textContent?.trim() || child.querySelector("img, canvas, table, hr")) {
        bottom = Math.max(bottom, child.getBoundingClientRect().bottom);
        break;
      }
  for (const frame of body.querySelectorAll(".nb-frame"))
    bottom = Math.max(bottom, frame.getBoundingClientRect().bottom);
  return bottom;
}

const naturalSize = (src: string): Promise<Size> =>
  new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => resolve({ width: 400, height: 300 });
    image.src = src;
  });

/** The page's own controls and text boxes: a press on one is never for a mark under it. */
const overControls = (target: EventTarget | null) =>
  target instanceof Element &&
  target.closest("[data-page-canvas-controls], [data-markup-typing]") !== null;

/**
 * The page is as long as its lowest mark, not only as its words, for a reader as for a writer:
 * the marks are laid over the writing's box and give it no height of their own.
 */
export function useRoomForMarks(
  bodyRef: RefObject<HTMLElement | null>,
  marks: readonly MarkupShape[],
) {
  const bottom = marksBottom(marks);
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body || bottom === 0) return;
    const fit = () => {
      const scale = body.getBoundingClientRect().width / PAGE_COLUMN;
      body.style.minHeight = `${Math.ceil(bottom * scale) + ROOM}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(body);
    return () => {
      observer.disconnect();
      body.style.minHeight = "";
    };
  }, [bodyRef, bottom]);
}

export const PageCanvas = memo(function PageCanvas({
  ref,
  marks,
  onChange,
  onPictureIntoText,
  onPasteFile,
  storePicture,
  sheetRef,
  bodyRef,
}: {
  ref: Ref<PageCanvasHandle>;
  marks: readonly MarkupShape[];
  onChange: (marks: MarkupShape[]) => void;
  /** A picture taken off the page and set into the text, where the words go round it. */
  onPictureIntoText: (mark: Extract<MarkupShape, { kind: "image" }>) => void;
  onPasteFile: (file: File) => void;
  storePicture: StorePicture;
  sheetRef: RefObject<HTMLElement | null>;
  bodyRef: RefObject<HTMLElement | null>;
}) {
  const [geometry, setGeometry] = useState<Geometry | null>(null);
  const [past, setPast] = useState<(readonly MarkupShape[])[]>([]);
  const [future, setFuture] = useState<(readonly MarkupShape[])[]>([]);
  /** The sheet takes the pointer everywhere: a tool is in hand, or marks are being picked. */
  const [drawing, setDrawing] = useState(false);
  const [overMark, setOverMark] = useState(false);

  // Not a layout effect: the sheet is round this component, so its ref is set only after those.
  useEffect(() => {
    const sheet = sheetRef.current;
    const body = bodyRef.current;
    if (!sheet || !body) return;
    const measure = () => {
      const column = body.getBoundingClientRect();
      const box = sheet.getBoundingClientRect();
      const next = {
        width: sheet.clientWidth,
        height: sheet.clientHeight,
        left: column.left - box.left - sheet.clientLeft,
        top: column.top - box.top - sheet.clientTop,
        scale: column.width / PAGE_COLUMN,
      };
      setGeometry((now) =>
        now && (Object.keys(next) as (keyof Geometry)[]).every((k) => now[k] === next[k])
          ? now
          : next,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(sheet);
    observer.observe(body);
    return () => observer.disconnect();
  }, [sheetRef, bodyRef]);

  const unit = PAGE_CANVAS_UNIT * (geometry?.scale ?? 1);
  const onSheet = useCallback(
    (list: readonly MarkupShape[]): MarkupShape[] =>
      geometry
        ? list.map((s) =>
            mapPoints(s, ([x, y]) => [
              (x * unit + geometry.left) / geometry.width,
              (y * unit + geometry.top) / geometry.height,
            ]),
          )
        : [],
    [geometry, unit],
  );
  const fromSheet = (list: readonly MarkupShape[]): MarkupShape[] =>
    geometry
      ? list.map((s) =>
          mapPoints(s, ([x, y]) => [
            (x * geometry.width - geometry.left) / unit,
            (y * geometry.height - geometry.top) / unit,
          ]),
        )
      : [];

  const markup = useMemo<ImageMarkup>(
    () => ({ rotation: 0, flipX: false, shapes: onSheet(marks) }),
    [marks, onSheet],
  );
  const keep = (next: MarkupShape[]) => {
    setPast((all) => [...all, marks].slice(-HISTORY_MAX));
    setFuture([]);
    onChange(next);
  };

  /** The middle of the part of the sheet that is on screen, as fractions of it. */
  const centre = () => {
    const sheet = sheetRef.current;
    const view = sheet?.parentElement?.getBoundingClientRect();
    if (!sheet || !view) return { x: 0.5, y: 0.5 };
    const box = sheet.getBoundingClientRect();
    const top = Math.max(box.top, view.top);
    const low = Math.min(box.bottom, view.bottom);
    return { x: 0.5, y: ((top + low) / 2 - box.top) / box.height };
  };

  const board = useMarkupBoard({
    markup,
    onCommit: (next) => keep(fromSheet(next.shapes)),
    onUndo: () => {
      const previous = past.at(-1);
      if (!previous) return;
      setPast((all) => all.slice(0, -1));
      setFuture((all) => [marks, ...all]);
      onChange([...previous]);
    },
    onRedo: () => {
      const next = future[0];
      if (!next) return;
      setFuture((all) => all.slice(1));
      setPast((all) => [...all, marks]);
      onChange([...next]);
    },
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    display: geometry ? { width: geometry.width, height: geometry.height, unit } : null,
    // The marks are the SVG under the surface; the canvas only shows the selection over them.
    paint: (ctx, _shown, out) => ctx.clearRect(0, 0, out.width, out.height),
    picture: false,
    storePicture,
    defaultTool: "select",
    defaultColour: "blue",
    keepInside: true,
    oneShot: true,
    centre,
    onPickTool: () => setDrawing(true),
    onPlaced: () => setDrawing(false),
  });

  const busy = board.gesture !== null || board.typing !== null;
  const live = drawing || overMark || busy;

  // The sheet's own listeners, ahead of the text's: they hand the board a press on a mark and
  // leave every other one to the words.
  const latest = useRef({ board, live, busy, overMark });
  useLayoutEffect(() => {
    latest.current = { board, live, busy, overMark };
  });
  useEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    let taken = false;
    const move = (event: PointerEvent) => {
      const now = latest.current;
      if (now.busy) return;
      const over = !overControls(event.target) && now.board.claims(event);
      // At once, not on the next frame: a press may follow right away, and it must land on the
      // words or on the mark, whichever is under it now.
      if (over !== now.overMark) flushSync(() => setOverMark(over));
    };
    const leave = () => {
      if (!latest.current.busy) setOverMark(false);
    };
    const down = (event: PointerEvent) => {
      taken = false;
      const now = latest.current;
      if (overControls(event.target)) return;
      // On the canvas already: it has the press itself.
      if (event.target instanceof HTMLCanvasElement && now.live) return;
      if (event.button === 0 && now.board.claims(event)) {
        taken = true;
        event.preventDefault();
        event.stopPropagation();
        now.board.onPointerDown(event);
        return;
      }
      if (now.board.typing) now.board.commitText();
      if (now.board.chosen.length > 0) now.board.setSelectedId(null);
    };
    const mouse = (event: MouseEvent) => {
      if (!taken) return;
      event.preventDefault();
      event.stopPropagation();
      latest.current.board.focusCanvas();
    };
    sheet.addEventListener("pointermove", move, true);
    sheet.addEventListener("pointerleave", leave);
    sheet.addEventListener("pointerdown", down, true);
    sheet.addEventListener("mousedown", mouse, true);
    return () => {
      sheet.removeEventListener("pointermove", move, true);
      sheet.removeEventListener("pointerleave", leave);
      sheet.removeEventListener("pointerdown", down, true);
      sheet.removeEventListener("mousedown", mouse, true);
    };
  }, [sheetRef]);

  const placePicture = (src: string, alt: string, natural: Size, at?: DOMRect): boolean => {
    const body = bodyRef.current;
    if (!body || !geometry) return false;
    const { scale } = geometry;
    const column = body.getBoundingClientRect();
    let box: { x: number; y: number; w: number; h: number };
    if (at) {
      box = {
        x: (at.left - column.left) / scale,
        y: (at.top - column.top) / scale,
        w: at.width / scale,
        h: at.height / scale,
      };
    } else {
      const fit = Math.min(1, (PAGE_COLUMN * 0.6) / natural.width, 520 / natural.height);
      const [w, h] = [Math.max(24, natural.width * fit), Math.max(24, natural.height * fit)];
      const below = Math.max((writingBottom(body) - column.top) / scale, marksBottom(marks)) + 16;
      box = { x: (PAGE_COLUMN - w) / 2, y: below, w, h };
    }
    const part = (n: number) => n / PAGE_CANVAS_UNIT;
    const added = board.addMarks(
      onSheet([
        {
          kind: "image",
          id: markId(),
          colour: "blue",
          width: 2,
          src,
          alt: alt.slice(0, 255) || undefined,
          x: part(box.x),
          y: part(box.y),
          w: part(box.w),
          h: part(box.h),
        },
      ]),
    );
    if (added && !at)
      requestAnimationFrame(() => {
        const view = sheetRef.current?.parentElement;
        if (!view) return;
        const top = body.getBoundingClientRect().top + box.y * scale;
        const room = view.getBoundingClientRect();
        if (top + box.h * scale > room.bottom || top < room.top)
          view.scrollTo({ top: view.scrollTop + top - room.top - 80, behavior: "smooth" });
      });
    return added;
  };
  const place = useRef(placePicture);
  useEffect(() => {
    place.current = placePicture;
  });

  useImperativeHandle(ref, () => ({
    pick: (item) => board.pickFromGallery(item, true),
    lift: (list, at) => {
      const body = bodyRef.current;
      if (!body || !geometry) return false;
      const column = body.getBoundingClientRect();
      const placed = list.map((s) =>
        mapPoints(s, ([x, y]) => [
          (at.left - column.left + x * at.width) / unit,
          (at.top - column.top + y * at.height) / unit,
        ]),
      );
      return board.addMarks(onSheet(copyMarks(placed, markId, marks, 0, 0)));
    },
    addPicture: (src, alt) => void naturalSize(src).then((size) => place.current(src, alt, size)),
    addPictureAt: (src, alt, at) => placePicture(src, alt, at, at),
  }));

  const done = () => {
    board.setSelectedId(null);
    board.setTool("select");
    setDrawing(false);
    bodyRef.current?.querySelector<HTMLElement>(".ProseMirror")?.focus({ preventScroll: true });
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    // An open menu's keys are its own: Escape shuts it and leaves what is picked picked.
    if (event.defaultPrevented) return;
    if (event.target instanceof Element && event.target.closest("[role=menu]")) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (!board.escape()) done();
      return;
    }
    board.handleKey(event.nativeEvent);
  };

  const label = T.page.label(drawingWords(marks));
  const tools = drawing || board.chosen.length > 0 || board.galleryOpen;

  return (
    <div
      className="pointer-events-none absolute inset-0 z-10 [&_canvas]:rounded-2xl"
      data-testid="page-canvas"
      onKeyDown={onKeyDown}
      onPaste={(event) => {
        const file = Array.from(event.clipboardData.files).find((f) => f.type.startsWith("image/"));
        if (!file) return;
        event.preventDefault();
        onPasteFile(file);
      }}
      onClick={(event) => event.stopPropagation()}
    >
      <MarkupSurface
        board={board}
        label={label}
        live={live}
        under={
          geometry && marks.length + board.shownMarkup.shapes.length > 0 ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 [&>svg]:block [&>svg]:size-full"
            >
              <SvgTree
                node={drawingSvg(
                  board.shownMarkup.shapes,
                  { width: geometry.width, height: geometry.height, unit },
                  label,
                  "visible",
                )}
              />
            </div>
          ) : null
        }
      />
      {tools ? (
        <div
          data-page-canvas-controls=""
          data-testid="page-canvas-toolbar"
          // A dock at the foot of the window, as a drawing's: it covers no words, and nothing
          // moves under the pointer when it appears.
          className="pointer-events-auto fixed inset-x-0 bottom-4 z-(--z-dropdown) mx-auto w-max max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-surface px-2 py-1.5 shadow-lg print:hidden"
        >
          <MarkupTools
            board={board}
            trailing={
              <button
                type="button"
                data-testid="page-canvas-done"
                onClick={done}
                className={`${buttonClass("secondary", "mini")} ml-1`}
              >
                {T.drawing.done}
              </button>
            }
          />
        </div>
      ) : null}
      <MarkupMenu
        board={board}
        surfaceLabel={T.page.surface}
        extra={(mark) =>
          mark.kind === "image" ? (
            <MenuButton
              testId="page-picture-into-text"
              onClick={() => {
                const stored = marks.find((s) => s.id === mark.id);
                if (stored?.kind !== "image") return;
                board.removeSelected();
                onPictureIntoText(stored);
              }}
            >
              {M.pictureIntoText}
            </MenuButton>
          ) : null
        }
      />
    </div>
  );
});
