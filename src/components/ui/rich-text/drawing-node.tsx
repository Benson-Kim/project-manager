"use client";

import { Node, mergeAttributes } from "@tiptap/core";
import type { DOMOutputSpec } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import { NodeSelection } from "@tiptap/pm/state";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditorState,
  type ReactNodeViewProps,
} from "@tiptap/react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useAnnouncer } from "@/components/ui/announcer";
import { buttonClass } from "@/components/ui/button-styles";
import {
  markId,
  MarkupMenu,
  MarkupSurface,
  MarkupTools,
  useMarkupBoard,
} from "@/components/ui/markup/markup-board";
import {
  DRAWING_ATTRIBUTE,
  DRAWING_DEFAULT,
  DRAWING_HEIGHT_ATTRIBUTE,
  DRAWING_MAX,
  DRAWING_MIN,
  DRAWING_WIDTH_ATTRIBUTE,
  drawingSide,
  drawingSvg,
  drawingWords,
  parseDrawing,
  placeInDrawing,
  resizeDrawing,
  SVG_NAMESPACE,
  type SvgElement,
} from "@/lib/markup/drawing";
import { usePageCanvas } from "@/components/ui/markup/page-canvas-context";
import { SvgTree } from "@/components/ui/markup/svg-tree";
import type { Size } from "@/lib/markup/markup";
import type { ImageMarkup, MarkupShape } from "@/lib/markup/schema";
import type { GalleryItem } from "@/lib/markup/shape-catalogue";
import { markup as markupMessages } from "@/lib/messages/diagrams";

/**
 * A drawing in text (ADR-0088): the shape gallery's shapes and lines, pen, labels and steps on a
 * blank surface that sits among a page's words. It is the marking-up board of the picture editor
 * (ADR-0087), the same tools, pointer, keys and right-click menu, worked in place. Each change is
 * one step of the text's own undo, so Ctrl+Z in the text or in the drawing walks back through
 * both alike.
 */

const T = markupMessages;

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    drawing: {
      /** A shape or line from the gallery: into the selected drawing, or a new one at the cursor. */
      insertDrawingShape: (item: GalleryItem) => ReturnType;
    };
  }
}

/** The mark just put in by the toolbar's gallery: its drawing selects it and takes the keys. */
let pendingMark: string | null = null;

const EMPTY: MarkupShape[] = [];

function shapesOf(attrs: Record<string, unknown>): MarkupShape[] {
  return Array.isArray(attrs.shapes) ? (attrs.shapes as MarkupShape[]) : EMPTY;
}

function sizeOf(attrs: Record<string, unknown>): Size {
  return {
    width: drawingSide(attrs.width as number, "width") ?? DRAWING_DEFAULT.width,
    height: drawingSide(attrs.height as number, "height") ?? DRAWING_DEFAULT.height,
  };
}

/** The width a new drawing may take: the text column's, at most its usual width. */
function columnWidth(surface: HTMLElement): number {
  const style = surface.ownerDocument.defaultView?.getComputedStyle(surface);
  const padding = style ? parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) : 0;
  const room = surface.clientWidth - (Number.isFinite(padding) ? padding : 0);
  return room > 0 ? Math.floor(room) : DRAWING_DEFAULT.width;
}

/** The same picture as the text's own output: elements made in the SVG namespace. */
function svgSpec(node: SvgElement): DOMOutputSpec {
  const attrs = Object.fromEntries(Object.entries(node.attrs).filter(([name]) => name !== "xmlns"));
  return [
    `${SVG_NAMESPACE} ${node.tag}`,
    attrs,
    ...node.children.map((child) => (typeof child === "string" ? child : svgSpec(child))),
  ];
}

function DrawingView({ node, editor, getPos, selected }: ReactNodeViewProps) {
  const shapes = shapesOf(node.attrs);
  const size = sizeOf(node.attrs);
  const { announce } = useAnnouncer();
  const page = usePageCanvas();
  const [active, setActive] = useState(false);
  const [display, setDisplay] = useState<Size | null>(null);
  /** The size being dragged out with the corner grip, before it is let go. */
  const [sizing, setSizing] = useState<Size | null>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const history = useEditorState({
    editor,
    selector: ({ editor: e }) => ({ canUndo: e.can().undo(), canRedo: e.can().redo() }),
  });

  // Undone away (or deleted) while it had the keys: they go back to the text, not lost with it.
  useEffect(
    () => () => {
      requestAnimationFrame(() => {
        const focused = document.activeElement;
        if (!focused || focused === document.body) editor.commands.focus();
      });
    },
    [editor],
  );

  const shown = sizing ?? size;
  const markup: ImageMarkup = { rotation: 0, flipX: false, shapes };

  /** The drawing's attributes changed as one step of the text's undo. */
  const write = useCallback(
    (attrs: Record<string, unknown>) => {
      const pos = getPos();
      if (typeof pos !== "number") return;
      editor
        .chain()
        .command(({ tr }) => {
          closeHistory(tr);
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs });
          return true;
        })
        .run();
    },
    [editor, getPos, node.attrs],
  );

  // The surface follows the column: the drawing's own size at most, in proportion.
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const fit = () => {
      const width = Math.max(1, frame.clientWidth);
      setDisplay({ width, height: Math.max(1, Math.round((width * shown.height) / shown.width)) });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [shown.width, shown.height]);

  const board = useMarkupBoard({
    markup,
    onCommit: (next) => write({ shapes: next.shapes }),
    onUndo: () => editor.commands.undo(),
    onRedo: () => editor.commands.redo(),
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    display,
    // The marks are the SVG under the surface; the canvas only shows the selection over them.
    paint: (ctx, _shown, out) => ctx.clearRect(0, 0, out.width, out.height),
    picture: false,
    storePicture: page?.storePicture,
    defaultTool: "select",
    defaultColour: "blue",
  });
  const { focusCanvas, selectMark } = board;

  // A shape just put in from the text's toolbar is selected, and the drawing takes the keys.
  useEffect(() => {
    if (!pendingMark || !display) return;
    const mark = shapes.find((s) => s.id === pendingMark);
    if (!mark) return;
    pendingMark = null;
    selectMark(mark);
    focusCanvas();
  }, [shapes, display, selectMark, focusCanvas]);

  /** Back to the text, the drawing selected there, so Delete or the arrows go on from it. */
  const leave = () => {
    const pos = getPos();
    if (typeof pos !== "number") return;
    board.setSelectedId(null);
    editor.chain().setNodeSelection(pos).focus().run();
  };

  /** Its marks put on the page where they are, and the drawing's own box taken away. */
  const lift = () => {
    const pos = getPos();
    const box = frameRef.current?.getBoundingClientRect();
    if (typeof pos !== "number" || !box || !page?.lift(shapes, box)) return;
    editor.commands.deleteRange({ from: pos, to: pos + node.nodeSize });
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (!board.escape()) leave();
      return;
    }
    board.handleKey(event.nativeEvent);
  };

  /** The corner grip: drag, or arrow keys (Shift: further), to make the drawing bigger or smaller. */
  const resizeTo = (next: Size, keep: boolean) => {
    const bounded = {
      width: Math.round(Math.min(DRAWING_MAX.width, Math.max(DRAWING_MIN.width, next.width))),
      height: Math.round(Math.min(DRAWING_MAX.height, Math.max(DRAWING_MIN.height, next.height))),
    };
    const moved = resizeDrawing(shapes, size, bounded);
    if (!moved) return;
    if (!keep) {
      setSizing(bounded);
      return;
    }
    setSizing(null);
    if (bounded.width === size.width && bounded.height === size.height) return;
    write({ shapes: moved, width: bounded.width, height: bounded.height });
    announce(T.drawing.resized(bounded.width, bounded.height));
  };

  const onGripDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || !display) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const scale = size.width / display.width;
    const start = { x: event.clientX, y: event.clientY };
    const at = (e: PointerEvent) => ({
      width: size.width + (e.clientX - start.x) * scale,
      height: size.height + (e.clientY - start.y) * scale,
    });
    const grip = event.currentTarget;
    const move = (e: PointerEvent) => resizeTo(at(e), false);
    const up = (e: PointerEvent) => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", up);
      resizeTo(at(e), true);
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", up);
  };

  const onGripKey = (event: React.KeyboardEvent) => {
    const step = event.shiftKey ? 50 : 10;
    const change: Record<string, [number, number]> = {
      ArrowRight: [step, 0],
      ArrowLeft: [-step, 0],
      ArrowDown: [0, step],
      ArrowUp: [0, -step],
    };
    const by = change[event.key];
    if (!by) return;
    event.preventDefault();
    event.stopPropagation();
    resizeTo({ width: size.width + by[0], height: size.height + by[1] }, true);
  };

  const label = T.drawing.label(drawingWords(shapes));
  const picture = drawingSvg(board.shownMarkup.shapes, shown, label);

  return (
    <NodeViewWrapper
      ref={setHost}
      className="relative my-3"
      data-testid="rich-text-drawing"
      onFocus={() => setActive(true)}
      onBlur={(event: React.FocusEvent) => {
        // Still in the drawing (its toolbar, gallery, menu or text box): it stays open.
        if (!event.currentTarget.contains(event.relatedTarget as HTMLElement | null))
          setActive(false);
      }}
      onKeyDown={onKeyDown}
    >
      {active ? (
        <div
          // A dock at the foot of the window while the drawing is worked on: it never covers the
          // words round the drawing or slips under the page's own toolbar, and nothing moves
          // under the pointer when it appears. Centred without a transform, which would carry the
          // gallery's fixed panel with it.
          className="fixed inset-x-0 bottom-4 z-(--z-dropdown) mx-auto w-max max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-surface px-2 py-1.5 shadow-lg print:hidden"
          data-testid="drawing-toolbar"
        >
          <MarkupTools
            board={board}
            trailing={
              <>
                {page ? (
                  <button
                    type="button"
                    data-testid="drawing-lift"
                    onClick={lift}
                    className={`${buttonClass("ghost", "mini")} ml-1`}
                  >
                    {T.page.lift}
                  </button>
                ) : null}
                <button
                  type="button"
                  data-testid="drawing-done"
                  onClick={leave}
                  className={`${buttonClass("secondary", "mini")} ml-1`}
                >
                  {T.drawing.done}
                </button>
              </>
            }
          />
        </div>
      ) : null}
      <div
        ref={frameRef}
        data-drawing-frame=""
        className={`relative rounded-sm ${
          active || selected
            ? "outline-1 -outline-offset-1 outline-line-strong outline-dashed"
            : "hover:outline-1 hover:-outline-offset-1 hover:outline-line hover:outline-dashed"
        }`}
        style={{ width: shown.width, maxWidth: "100%" }}
      >
        <MarkupSurface
          board={board}
          label={label}
          under={
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 [&>svg]:block [&>svg]:size-full"
            >
              <SvgTree node={picture} />
            </div>
          }
        />
        {active ? (
          <button
            type="button"
            aria-label={T.drawing.resize}
            aria-keyshortcuts="ArrowRight ArrowLeft ArrowDown ArrowUp"
            data-testid="drawing-resize"
            onPointerDown={onGripDown}
            onKeyDown={onGripKey}
            className="absolute -right-1.5 -bottom-1.5 size-3 cursor-nwse-resize rounded-sm border border-accent bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          />
        ) : null}
      </div>
      <MarkupMenu board={board} surfaceLabel={T.drawing.surface} container={host} />
    </NodeViewWrapper>
  );
}

/**
 * The drawing node: a block of the text that holds nothing but itself. Its marks and size are its
 * attributes; written out it is the stored form the sanitiser checks (drawing.ts), with its SVG.
 */
export const Drawing = Node.create({
  name: "drawing",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,
  isolating: true,

  addAttributes() {
    return {
      shapes: {
        default: EMPTY,
        parseHTML: (element) => parseDrawing(element.getAttribute(DRAWING_ATTRIBUTE)) ?? EMPTY,
        renderHTML: () => ({}),
      },
      width: {
        default: DRAWING_DEFAULT.width,
        parseHTML: (element) =>
          drawingSide(element.getAttribute(DRAWING_WIDTH_ATTRIBUTE), "width") ??
          DRAWING_DEFAULT.width,
        renderHTML: () => ({}),
      },
      height: {
        default: DRAWING_DEFAULT.height,
        parseHTML: (element) =>
          drawingSide(element.getAttribute(DRAWING_HEIGHT_ATTRIBUTE), "height") ??
          DRAWING_DEFAULT.height,
        renderHTML: () => ({}),
      },
    };
  },

  parseHTML() {
    return [{ tag: `div[${DRAWING_ATTRIBUTE}]`, priority: 60 }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const shapes = shapesOf(node.attrs);
    const size = sizeOf(node.attrs);
    const attrs: Record<string, string> = mergeAttributes(HTMLAttributes, {
      [DRAWING_ATTRIBUTE]: JSON.stringify(shapes),
      [DRAWING_WIDTH_ATTRIBUTE]: String(size.width),
      [DRAWING_HEIGHT_ATTRIBUTE]: String(size.height),
    });
    // With its picture, so a copy pasted into another program shows the drawing.
    return ["div", attrs, svgSpec(drawingSvg(shapes, size, T.drawing.label(drawingWords(shapes))))];
  },

  addNodeView() {
    return ReactNodeViewRenderer(DrawingView, {
      // The drawing handles its own pointer and keys; the text never sees them.
      stopEvent: () => true,
      ignoreMutation: () => true,
    });
  },

  addCommands() {
    return {
      insertDrawingShape:
        (item) =>
        ({ state, tr, dispatch, view }) => {
          const look = { id: markId(), colour: "blue" as const, width: 2 };
          const { selection } = state;
          // Into the drawing that is selected, as one more shape in it.
          if (selection instanceof NodeSelection && selection.node.type.name === this.name) {
            const shapes = shapesOf(selection.node.attrs);
            const mark = placeInDrawing(item, sizeOf(selection.node.attrs), shapes.length, look);
            if (!mark) return false;
            if (dispatch) {
              pendingMark = mark.id;
              tr.setNodeMarkup(selection.from, undefined, {
                ...selection.node.attrs,
                shapes: [...shapes, mark],
              });
            }
            return true;
          }
          const size = {
            width: Math.min(DRAWING_DEFAULT.width, columnWidth(view.dom)),
            height: DRAWING_DEFAULT.height,
          };
          const mark = placeInDrawing(item, size, 0, look);
          if (!mark) return false;
          if (dispatch) {
            pendingMark = mark.id;
            const drawing = this.type.create({ shapes: [mark], ...size });
            tr.replaceSelectionWith(drawing).scrollIntoView();
          }
          return true;
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      // From the text: Enter on a selected drawing goes into it.
      Enter: ({ editor }) => {
        const { selection } = editor.state;
        if (!(selection instanceof NodeSelection) || selection.node.type.name !== this.name)
          return false;
        const dom = editor.view.nodeDOM(selection.from);
        const canvas = dom instanceof HTMLElement ? dom.querySelector("canvas") : null;
        if (!canvas) return false;
        canvas.focus();
        return true;
      },
    };
  },
});
