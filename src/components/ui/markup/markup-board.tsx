"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useAnnouncer } from "@/components/ui/announcer";
import { buttonClass } from "@/components/ui/button-styles";
import { ContextMenu } from "@/components/ui/context-menu";
import { Menu, MenuButton, MenuSeparator } from "@/components/ui/menu";
import { useToast } from "@/components/ui/toast";
import { ToolbarHint } from "@/components/ui/rich-text/toolbar-hint";
import {
  ALIGNMENTS,
  alignMarks,
  boundsOfAll,
  copyMarks,
  GROUP_HANDLES,
  groupMarks,
  isOneGroup,
  joinablePair,
  joinMarks,
  moveMarks,
  reorderMarks,
  sizeMarks,
  spaceMarks,
  turnedBounds,
  turnMarks,
  ungroupMarks,
  unitsOf,
  withGroups,
  type Alignment,
  type GroupHandle,
} from "@/lib/markup/arrange";
import { LINE_JUMPS, type LineJump } from "@/lib/markup/line-cuts";
import {
  angleOf,
  dragHandle,
  draggedShape,
  flipMarkup,
  handleAt,
  handlesOf,
  isJoinable,
  lineWords,
  mapPoints,
  MARKUP_HEX,
  middleOf,
  nextStep,
  NUDGE,
  NUDGE_FAR,
  perUnit,
  placedShape,
  reconnect,
  resizeShape,
  reverseLine,
  rotateMarkup,
  scaleMarks,
  shapeAt,
  shapeBounds,
  siteNear,
  sitesOf,
  textSize,
  thinPoints,
  turnPoint,
  type Handle,
  type MarkOrder,
  type MarkSpec,
  type Size,
} from "@/lib/markup/markup";
import {
  MARKUP_COLOURS,
  MARKUP_FILLS,
  MARKUP_PEN_POINTS_MAX,
  MARKUP_SHAPE_TEXT_MAX,
  MARKUP_SHAPES_MAX,
  MARKUP_TEXT_MAX,
  MARKUP_WIDTHS,
  type ImageMarkup,
  type MarkupColour,
  type MarkupFill,
  type MarkupShape,
  type MarkupSite,
} from "@/lib/markup/schema";
import {
  galleryItem,
  LINE_HEADS,
  readRecent,
  withRecent,
  type GalleryItem,
  type LineRoute,
} from "@/lib/markup/shape-catalogue";
import { markup as markupMessages } from "@/lib/messages/diagrams";
import { ShapeGallery } from "./shape-gallery";

/**
 * The marking-up board (ADR-0087, ADR-0088): the tools, the pointer and the keys that put the
 * gallery's shapes, lines, pen strokes, labels and steps on a surface, select, move, resize,
 * connect, restack and restyle them. A picture's editor (a dialog) and a drawing in a page's text
 * both use it; each keeps the marks and their history its own way and hands them in.
 */

const T = markupMessages;

/** The tools: pick and move, a gallery shape, a gallery line, and the drawing tools. */
export const MARKUP_TOOLS = [
  "select",
  "shape",
  "line",
  "pen",
  "highlight",
  "text",
  "step",
  "redact",
] as const;
export type MarkupTool = (typeof MARKUP_TOOLS)[number];

/** The buttons beside the Shapes gallery, and their keys. */
const BUTTON_TOOLS = ["pen", "highlight", "text", "step", "redact"] as const;
type ButtonTool = "select" | (typeof BUTTON_TOOLS)[number];
const BUTTON_KEYS: Record<ButtonTool, string> = {
  select: "V",
  pen: "P",
  highlight: "H",
  text: "T",
  step: "N",
  redact: "X",
};
/** Keys straight to a favourite of the gallery: A arrow, L line, R rectangle, O oval. */
const GALLERY_KEYS: Record<string, string> = {
  a: "line:straight-end",
  l: "line:straight-none",
  r: "shape:rect",
  o: "shape:oval",
};

/** The gallery's choices that have a key of their own, for their hover names. */
export const GALLERY_SHORTCUTS: Record<string, string> = {
  ...Object.fromEntries(Object.entries(GALLERY_KEYS).map(([k, item]) => [item, k.toUpperCase()])),
  "tool:text": "T",
  "tool:pen": "P",
  "tool:highlight": "H",
};

/** The toolbar controls that show their name and key on hover (ADR-0042, ADR-0087). */
const hintedControl = (target: EventTarget | null): HTMLElement | null =>
  target instanceof Element ? target.closest<HTMLElement>("button[aria-label]") : null;

const RECENT_STORE = "notes.markup.recent-shapes";

/** In screen pixels: how far outside a selected box its handles sit, and how near snaps. */
const HANDLE_PAD = 10;
/** The selection's colour: its frame, handles and connection points. */
const SELECTION = "#6366f1";
const HANDLE_REACH = 8;
const SITE_REACH = 7;
const SNAP_REACH = 14;
/** How far past the frame the turning handle stands. */
const TURN_REACH = 22;
/** Shift, the toolbar and the keys turn by this much. */
const TURN_STEP = 15;

/** Ctrl + arrow keys change where the selected mark sits in the stack; with Shift, to the end. */
const ORDER_KEYS: Record<string, [MarkOrder, MarkOrder]> = {
  ArrowUp: ["forward", "front"],
  ArrowDown: ["backward", "back"],
};

const TOOL_ICONS: Record<ButtonTool, ReactNode> = {
  select: <path d="M5 3l14 7-6 2-2 6z" />,
  pen: <path d="M4 20c4-1 5-6 8-9s6-4 8-7" />,
  highlight: (
    <>
      <path d="M15 4l5 5-8 8H7v-5z" />
      <line x1="4" y1="20" x2="20" y2="20" />
    </>
  ),
  text: (
    <>
      <polyline points="5 7 5 5 19 5 19 7" />
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="9" y1="19" x2="15" y2="19" />
    </>
  ),
  step: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M11 9l2-1v8" />
    </>
  ),
  redact: <rect x="3" y="8" width="18" height="8" rx="1" fill="currentColor" />,
};

/** Which way the pointer reads over each handle. */
const HANDLE_CURSORS: Record<Handle, string> = {
  nw: "cursor-nwse-resize",
  se: "cursor-nwse-resize",
  ne: "cursor-nesw-resize",
  sw: "cursor-nesw-resize",
  n: "cursor-ns-resize",
  s: "cursor-ns-resize",
  e: "cursor-ew-resize",
  w: "cursor-ew-resize",
  start: "cursor-move",
  end: "cursor-move",
};

export function MarkupIcon({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

const segment =
  "inline-flex h-8 items-center rounded-lg border border-line bg-surface-sunken p-0.5";
export const segmentItem = (active: boolean) =>
  `inline-flex h-full items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors duration-(--duration-fast) ${
    active ? "bg-surface text-accent shadow-sm" : "text-ink-muted hover:text-ink"
  }`;
export const markupIconButton =
  "inline-flex size-8 items-center justify-center rounded-md text-ink-muted transition-colors duration-(--duration-fast) hover:bg-surface-sunken hover:text-ink disabled:pointer-events-none disabled:opacity-40";

let markCounter = 0;
export const markId = () => `mk-${Date.now().toString(36)}-${(markCounter += 1).toString(36)}`;

/** What a mark is called when the keyboard lands on it. */
export function kindName(shape: MarkupShape): string {
  switch (shape.kind) {
    case "shape":
      return T.shapeNames[`shape:${shape.shape}`] ?? T.shapes;
    case "line":
      return T.shapeNames[`line:${shape.route}-${shape.heads}`] ?? T.tool.line;
    case "pen":
      return shape.highlight ? T.tool.highlight : T.tool.pen;
    default:
      return T.tool[shape.kind];
  }
}

/** The marks drawn by dragging a box or a line out (the rest are placed or traced). */
const isDragSpec = (
  spec: MarkSpec,
): spec is Extract<MarkSpec, { kind: "shape" | "line" | "redact" }> =>
  spec.kind === "shape" || spec.kind === "line" || spec.kind === "redact";

/** A line's end held to a shape's connection point. */
type End = { id: string; site: MarkupSite };

type Gesture =
  | { kind: "draw"; shape: MarkupShape; spec: MarkSpec; x0: number; y0: number; from?: End }
  /** `pick`: what a press that never moves picks, out of several already picked. */
  | {
      kind: "move";
      ids: string[];
      x0: number;
      y0: number;
      dx: number;
      dy: number;
      pick?: string;
    }
  /** `ox`, `oy`: where on the handle it was caught, so it does not jump to the pointer. */
  | { kind: "resize"; id: string; handle: Handle; shape: MarkupShape; ox: number; oy: number }
  | { kind: "size"; ids: string[]; handle: GroupHandle; px: number; py: number }
  | { kind: "turn"; ids: string[]; cx: number; cy: number; start: number; degrees: number }
  | { kind: "band"; x0: number; y0: number; x1: number; y1: number; kept: string[] };

/** The stacking choices of a mark's menu, with their keys. */
const ORDER_ITEMS: [MarkOrder, string, string][] = [
  ["front", "Ctrl+Shift+↑", "Control+Shift+ArrowUp"],
  ["forward", "Ctrl+↑", "Control+ArrowUp"],
  ["backward", "Ctrl+↓", "Control+ArrowDown"],
  ["back", "Ctrl+Shift+↓", "Control+Shift+ArrowDown"],
];

/** A right-click menu: where it opened, on the screen, and the mark it is for. */
type MenuAt = { x: number; y: number; id: string | null };

type Typing =
  | { mode: "label"; x: number; y: number; id: string | null; text: string }
  | { mode: "shape"; id: string; text: string }
  | { mode: "line"; id: string; text: string };

/** What the board reads off a pointer, from the canvas or from the page under it. */
export interface PointerLike {
  button: number;
  clientX: number;
  clientY: number;
  pointerId: number;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  preventDefault: () => void;
}

const DEFAULT_SHAPE = galleryItem("shape:rect")!;
const DEFAULT_LINE = galleryItem("line:straight-end")!;

// ── The mark clipboard ────────────────────────────────────────────────────────────────────
// One for the whole page: a shape copied on a picture pastes into a drawing, and back.

interface Clip {
  marks: MarkupShape[];
  /** The surface they were copied from, so they keep their size on another. */
  from: Size;
  /**
   * Their pictures' files, by address, read when they were copied: a file belongs to the record
   * it was put on, and goes once nothing there shows it, so another page needs a copy of its own.
   */
  files: ReadonlyMap<string, Promise<Blob | null>>;
}

const readPicture = (src: string): Promise<Blob | null> =>
  fetch(src)
    .then((response) => (response.ok ? response.blob() : null))
    .catch(() => null);

const clipOf = (marks: MarkupShape[], from: Size): Clip => ({
  marks,
  from,
  files: new Map(
    marks.flatMap((s) => (s.kind === "image" ? [[s.src, readPicture(s.src)] as const] : [])),
  ),
});

let clipboardMark: Clip | null = null;
const clipboardListeners = new Set<() => void>();
function setClipboardMark(clip: Clip | null) {
  clipboardMark = clip;
  for (const listener of clipboardListeners) listener();
}
const subscribeClipboard = (listener: () => void) => {
  clipboardListeners.add(listener);
  return () => clipboardListeners.delete(listener);
};

/** Remembers a gallery pick for the Recently used row, kept in the browser. */
export function useRecentShapes(): [string[], (key: string) => void] {
  const [recent, setRecent] = useState<string[]>(() =>
    typeof window === "undefined" ? [] : readRecent(window.localStorage.getItem(RECENT_STORE)),
  );
  const remember = useCallback((key: string) => {
    setRecent((current) => {
      const next = withRecent(current, key);
      try {
        window.localStorage.setItem(RECENT_STORE, JSON.stringify(next));
      } catch {
        // A full or blocked store only loses the recently used row.
      }
      return next;
    });
  }, []);
  return [recent, remember];
}

export type StorePicture = (
  file: Blob,
) => Promise<{ ok: true; src: string } | { ok: false; message: string }>;

export interface MarkupBoardOptions {
  /** The marks as they stand; positions are fractions of the surface. */
  markup: ImageMarkup;
  /** A change made: the host keeps it, and its history. */
  onCommit: (next: ImageMarkup) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** The surface's size on screen, in CSS pixels; null until it is laid out. */
  display: Size | null;
  /** What sits under the marks: the picture, or nothing (a drawing draws its marks itself). */
  paint: (ctx: CanvasRenderingContext2D, shown: ImageMarkup, out: Size) => void;
  /** A picture can hide part of itself, turn and flip; a drawing cannot. */
  picture: boolean;
  defaultTool: MarkupTool;
  defaultColour: MarkupColour;
  /** Ctrl+S. */
  onSave?: () => void;
  /** Marks stay within the sides and the top: a page, which grows downwards. */
  keepInside?: boolean;
  /** Back to picking once a shape, a line or a label is placed, as office apps do. */
  oneShot?: boolean;
  /** Where a mark placed by a key goes, as fractions; the middle when left out. */
  centre?: () => { x: number; y: number };
  /** Puts a pasted picture's file where this surface keeps its own; without it none is pasted. */
  storePicture?: StorePicture;
  onPickTool?: (tool: MarkupTool) => void;
  onPlaced?: () => void;
}

export type MarkupBoard = ReturnType<typeof useMarkupBoard>;

/** The board's state and actions, shared by its toolbar, its surface and its menu. */
export function useMarkupBoard(options: MarkupBoardOptions) {
  const { markup, display, picture } = options;
  const { announce } = useAnnouncer();
  const { toast } = useToast();
  const [tool, setTool] = useState<MarkupTool>(options.defaultTool);
  const [shapeItem, setShapeItem] = useState<GalleryItem>(DEFAULT_SHAPE);
  const [lineItem, setLineItem] = useState<GalleryItem>(DEFAULT_LINE);
  const [lastGallery, setLastGallery] = useState<"shape" | "line">("line");
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [recent, rememberRecent] = useRecentShapes();
  const [colour, setColour] = useState<MarkupColour>(options.defaultColour);
  const [width, setWidth] = useState<number>(2);
  const [fill, setFill] = useState<MarkupFill>("none");
  const [redactStyle, setRedactStyle] = useState<"solid" | "pixelate">("solid");
  const [jump, setJump] = useState<LineJump | null>(null);
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);
  const setSelectedId = useCallback(
    (id: string | null) => setSelectedIds(id === null ? [] : [id]),
    [],
  );
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [hoverCursor, setHoverCursor] = useState<string | null>(null);
  const [typing, setTyping] = useState<Typing | null>(null);
  /** The shape whose connection points show while a line is drawn or the line tool hovers. */
  const [sitesFor, setSitesFor] = useState<string | null>(null);
  /** The connection point a line's end has snapped to, as fractions of the surface. */
  const [snap, setSnap] = useState<{ x: number; y: number } | null>(null);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const clipboard = useSyncExternalStore(
    subscribeClipboard,
    () => clipboardMark,
    () => null,
  );
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const attachCanvas = useCallback((element: HTMLCanvasElement | null) => {
    canvasRef.current = element;
  }, []);

  const pixelRatio = typeof window === "undefined" ? 1 : Math.min(window.devicePixelRatio || 1, 2);
  const out: Size | null = display
    ? {
        width: Math.round(display.width * pixelRatio),
        height: Math.round(display.height * pixelRatio),
        ...(display.unit ? { unit: display.unit * pixelRatio } : {}),
      }
    : null;

  /** A step of the surface on each axis: even both ways on a page that grows. */
  const per = perUnit(out);
  const put = (shapes: readonly MarkupShape[]) => reconnect(shapes, out ?? undefined);

  /** A move held within the sides and the top of a page. */
  const inside = (ids: readonly string[], dx: number, dy: number): [number, number] => {
    if (!options.keepInside || !out) return [dx, dy];
    const box = boundsOfAll(
      markup.shapes.filter((s) => ids.includes(s.id)),
      out,
    );
    if (!box) return [dx, dy];
    const left = box.x / out.width;
    const right = (box.x + box.w) / out.width;
    return [
      box.w >= out.width ? dx : Math.min(Math.max(dx, Math.min(0, -left)), Math.max(0, 1 - right)),
      Math.max(dy, Math.min(0, -box.y / out.height)),
    ];
  };

  // The marks on screen: committed ones, with whatever is being drawn, moved, sized or turned.
  // Lines held to a shape follow it while it is dragged.
  const shown: MarkupShape[] = (() => {
    const g = gesture;
    if (!out) return markup.shapes;
    switch (g?.kind) {
      case "move":
        return put(moveMarks(markup.shapes, g.ids, ...inside(g.ids, g.dx, g.dy)));
      case "resize":
        return put(markup.shapes.map((s) => (s.id === g.id ? g.shape : s)));
      case "size":
        return put(sizeMarks(markup.shapes, g.ids, g.handle, g.px, g.py, out));
      case "turn":
        return put(turnMarks(markup.shapes, g.ids, g.degrees, out));
      case "draw":
        return [...markup.shapes, g.shape];
      default:
        return markup.shapes;
    }
  })();

  /** The turning handle of the marks picked, in pixels: above them, or below when there is no room. */
  const turnHandle = (marks: readonly MarkupShape[]) => {
    const one = marks.length === 1 ? marks[0]! : null;
    if (!out || marks.length === 0 || one?.kind === "step" || one?.kind === "redact") return null;
    if (one?.kind === "line") return null;
    const reach = (HANDLE_PAD + TURN_REACH) * pixelRatio;
    const box = one ? shapeBounds(one, out) : boundsOfAll(marks, out)!;
    const middle: [number, number] = [box.x + box.w / 2, box.y + box.h / 2];
    const turn = one ? angleOf(one) : 0;
    const above = turnPoint([middle[0], box.y - reach], middle, turn);
    const fits = above[0] > 4 && above[1] > 4 && above[0] < out.width - 4 && above[1] < out.height;
    const [x, y] = fits ? above : turnPoint([middle[0], box.y + box.h + reach], middle, turn);
    const [fx, fy] = turnPoint(
      [middle[0], fits ? box.y - HANDLE_PAD * pixelRatio : box.y + box.h + HANDLE_PAD * pixelRatio],
      middle,
      turn,
    );
    return { x, y, fx, fy, cx: middle[0], cy: middle[1] };
  };

  /** The corner handles round several picked marks. */
  const groupHandles = (marks: readonly MarkupShape[]) => {
    const box = out && marks.length > 1 ? boundsOfAll(marks, out) : null;
    if (!box) return [];
    const pad = HANDLE_PAD * pixelRatio;
    return GROUP_HANDLES.map((id) => ({
      id,
      x: id.includes("w") ? box.x - pad : box.x + box.w + pad,
      y: id.includes("n") ? box.y - pad : box.y + box.h + pad,
    }));
  };

  // Words being typed into a shape show in the box over it, not twice.
  const editing = typing?.mode === "shape" || typing?.mode === "line" ? typing.id : null;
  const shownMarkup: ImageMarkup = {
    ...markup,
    shapes: shown.map((s) => (s.id === editing ? ({ ...s, text: "" } as MarkupShape) : s)),
  };

  const paint = options.paint;
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !out) return;
    canvas.width = out.width;
    canvas.height = out.height;
    paint(ctx, shownMarkup, out);
    ctx.save();
    ctx.strokeStyle = SELECTION;
    ctx.lineWidth = 1.5 * pixelRatio;
    const picked = shown.filter((s) => selectedIds.includes(s.id));
    const size = 8 * pixelRatio;
    const square = (x: number, y: number) => {
      ctx.beginPath();
      ctx.rect(x - size / 2, y - size / 2, size, size);
      ctx.fill();
      ctx.stroke();
    };
    const ring = (x: number, y: number) => {
      ctx.beginPath();
      ctx.arc(x, y, size / 2 + 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    };
    ctx.fillStyle = "#ffffff";
    const frame = [5 * pixelRatio, 4 * pixelRatio];
    const pad = HANDLE_PAD * pixelRatio;
    const turning = turnHandle(picked);
    if (turning) {
      ctx.beginPath();
      ctx.moveTo(turning.fx, turning.fy);
      ctx.lineTo(turning.x, turning.y);
      ctx.stroke();
      ring(turning.x, turning.y);
    }
    const only = picked.length === 1 ? picked[0]! : null;
    if (only) {
      if (only.kind !== "line") {
        const b = shapeBounds(only, out);
        const [cx, cy] = middleOf(only, out);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate((angleOf(only) * Math.PI) / 180);
        ctx.setLineDash(frame);
        ctx.strokeRect(b.x - cx - pad, b.y - cy - pad, b.w + pad * 2, b.h + pad * 2);
        ctx.restore();
      }
      for (const h of handlesOf(only, out, only.kind === "line" ? 0 : pad))
        if (h.id === "start" || h.id === "end") ring(h.x, h.y);
        else square(h.x, h.y);
    } else if (picked.length > 1) {
      ctx.save();
      ctx.globalAlpha = 0.5;
      for (const mark of picked) {
        const b = turnedBounds(mark, out);
        ctx.strokeRect(b.x - 2, b.y - 2, b.w + 4, b.h + 4);
      }
      ctx.restore();
      const b = boundsOfAll(picked, out)!;
      ctx.setLineDash(frame);
      ctx.strokeRect(b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2);
      ctx.setLineDash([]);
      for (const h of groupHandles(picked)) square(h.x, h.y);
    }
    if (gesture?.kind === "band") {
      const [x, y] = [
        Math.min(gesture.x0, gesture.x1) * out.width,
        Math.min(gesture.y0, gesture.y1) * out.height,
      ];
      const w = Math.abs(gesture.x1 - gesture.x0) * out.width;
      const h = Math.abs(gesture.y1 - gesture.y0) * out.height;
      ctx.save();
      ctx.globalAlpha = 0.12;
      ctx.fillStyle = SELECTION;
      ctx.fillRect(x, y, w, h);
      ctx.restore();
      ctx.strokeRect(x, y, w, h);
    }
    // Connection points: on the selected shape, and on the shape a line is being led to.
    const withSites = shown.filter(
      (s) => isJoinable(s) && (s.id === only?.id || s.id === sitesFor),
    );
    for (const shape of withSites)
      for (const site of sitesOf(shape, out)) {
        const hot =
          snap !== null &&
          Math.abs(site.x - snap.x * out.width) < 0.5 &&
          Math.abs(site.y - snap.y * out.height) < 0.5;
        ctx.beginPath();
        ctx.arc(site.x, site.y, (hot ? 5 : 3.5) * pixelRatio, 0, Math.PI * 2);
        ctx.fillStyle = hot ? SELECTION : "#ffffff";
        ctx.fill();
        ctx.lineWidth = 1.5 * pixelRatio;
        ctx.strokeStyle = SELECTION;
        ctx.stroke();
      }
    ctx.restore();
  });

  /** A change made: handed to the host, with lines held to shapes put back on them. */
  const commit = (next: ImageMarkup) => options.onCommit({ ...next, shapes: put(next.shapes) });

  const undo = () => {
    options.onUndo();
    setSelectedId(null);
  };
  const redo = () => {
    options.onRedo();
    setSelectedId(null);
  };

  const chosen = markup.shapes.filter((s) => selectedIds.includes(s.id));
  const chosenIds = chosen.map((s) => s.id);
  /** The one mark picked; null for none or several. */
  const selected = chosen.length === 1 ? chosen[0]! : null;
  const selectedId = selected?.id ?? null;
  const look = () => ({ id: markId(), colour, width });

  /** What the tool draws next. */
  const specFor = (t: MarkupTool): MarkSpec | null => {
    if (t === "shape" && shapeItem.type === "shape")
      return { kind: "shape", shape: shapeItem.shape, fill };
    if (t === "line" && lineItem.type === "line")
      return { kind: "line", route: lineItem.route, heads: lineItem.heads };
    if (t === "redact") return picture ? { kind: "redact", style: redactStyle } : null;
    if (t === "pen" || t === "highlight" || t === "step") return { kind: t };
    return null;
  };

  const changeSelected = (change: (shape: MarkupShape) => MarkupShape) => {
    if (chosen.length === 0) return;
    commit({
      ...markup,
      shapes: markup.shapes.map((s) => (chosenIds.includes(s.id) ? change(s) : s)),
    });
  };

  /** A change of colour, size, fill or redaction style: to the selected mark, and the next one. */
  const restyle = (
    change: Partial<{
      colour: MarkupColour;
      width: number;
      fill: MarkupFill;
      style: "solid" | "pixelate";
    }>,
  ) => {
    if (change.colour) setColour(change.colour);
    if (change.width) setWidth(change.width);
    if (change.fill) setFill(change.fill);
    if (change.style) setRedactStyle(change.style);
    if (chosen.length === 0) return;
    const { style, fill: newFill, ...rest } = change;
    changeSelected(
      (s) =>
        ({
          ...s,
          ...rest,
          ...(s.kind === "redact" && style ? { style } : {}),
          ...(s.kind === "shape" && newFill ? { fill: newFill } : {}),
        }) as MarkupShape,
    );
  };

  /** Selects a mark and takes up its look, so the next mark drawn matches. */
  const selectMark = (shape: MarkupShape | null, say = false) => {
    const ids = shape ? withGroups(markup.shapes, [shape.id]) : [];
    setSelectedIds(ids);
    if (!shape) return;
    setColour(shape.colour);
    setWidth(shape.width);
    if (shape.kind === "redact") setRedactStyle(shape.style);
    if (shape.kind === "shape") setFill(shape.fill);
    if (shape.kind === "line") setJump(shape.jump ?? null);
    if (say && ids.length > 1) announce(T.picked(ids.length));
    else if (say)
      announce(T.markOf(kindName(shape), markup.shapes.indexOf(shape) + 1, markup.shapes.length));
  };

  /** Picks several marks, each with its group. */
  const selectMarks = (ids: readonly string[]) => {
    const all = withGroups(markup.shapes, ids);
    setSelectedIds(all);
    if (all.length > 1) announce(T.picked(all.length));
  };

  /** Whether this many more marks fit; says so when they do not. */
  const hasRoom = (count: number) => {
    if (markup.shapes.length + count <= MARKUP_SHAPES_MAX) return true;
    toast({ variant: "error", title: T.full(MARKUP_SHAPES_MAX) });
    return false;
  };

  /** Adds a mark and selects it, so its handles and the arrow keys work on it straight away. */
  const addMark = (shape: MarkupShape, select = true) => {
    if (!hasRoom(1)) return;
    commit({ ...markup, shapes: [...markup.shapes, shape] });
    setSelectedId(select ? shape.id : null);
    announce(T.markAdded(kindName(shape)));
    if (options.oneShot && (tool === "shape" || tool === "line" || tool === "text")) {
      setTool("select");
      options.onPlaced?.();
    }
  };

  /** Adds marks together, picked: all of them, or none when there is no room. */
  const addMarks = (marks: readonly MarkupShape[]): boolean => {
    if (marks.length === 0 || !hasRoom(marks.length)) return false;
    commit({ ...markup, shapes: [...markup.shapes, ...marks] });
    setSelectedIds(marks.map((s) => s.id));
    announce(marks.length === 1 ? T.markAdded(kindName(marks[0]!)) : T.picked(marks.length));
    return true;
  };

  const removeSelected = () => {
    if (chosen.length === 0) return;
    commit({ ...markup, shapes: markup.shapes.filter((s) => !chosenIds.includes(s.id)) });
    setSelectedId(null);
    announce(T.markDeleted);
  };

  const duplicateSelected = () =>
    addMarks(copyMarks(chosen, markId, markup.shapes, 0.03 * per.x, 0.03 * per.y));

  const copySelected = () => {
    if (chosen.length === 0 || !display) return;
    setClipboardMark(clipOf(chosen, display));
    announce(T.copied);
  };
  const cutSelected = () => {
    if (chosen.length === 0 || !display) return;
    setClipboardMark(clipOf(chosen, display));
    removeSelected();
  };
  /** Puts a copy of the clip's marks here, a step on from the last one, so pastes fan out. */
  const place = ({ marks, from, files }: Clip) => {
    if (marks.length === 0 || !display) return;
    const sized =
      from.width === display.width && from.height === display.height
        ? marks
        : scaleMarks(marks, from.width / display.width, from.height / display.height);
    let copies = copyMarks(sized, markId, markup.shapes, 0.03 * per.x, 0.03 * per.y);
    const box = boundsOfAll(copies, display);
    if (box && (box.x >= display.width || box.y >= display.height || box.x + box.w <= 0)) {
      // Copied from further down a bigger surface: put where this one can be seen.
      const at = options.centre?.() ?? { x: 0.5, y: 0.5 };
      copies = moveMarks(
        copies,
        copies.map((s) => s.id),
        at.x - (box.x + box.w / 2) / display.width,
        at.y - (box.y + box.h / 2) / display.height,
      );
    }
    if (addMarks(copies)) setClipboardMark({ marks: copies, from: display, files });
  };
  // A picture's file is stored before it is placed; by then the marks may have changed, or the
  // page been left, so the paste goes through the board as it is at that moment.
  const placeNow = useRef<typeof place | null>(null);
  useEffect(() => {
    placeNow.current = place;
    return () => {
      placeNow.current = null;
    };
  });

  /** The clip with a file of this surface's own for each picture it does not show already. */
  const withOwnPictures = async (clip: Clip, missing: readonly string[]): Promise<Clip> => {
    const stored = new Map<string, string>();
    const files = new Map(clip.files);
    let problem: string | null = null;
    await Promise.all(
      missing.map(async (src) => {
        const file = options.storePicture ? await clip.files.get(src) : null;
        const result = file ? await options.storePicture?.(file) : null;
        if (result?.ok) {
          stored.set(src, result.src);
          files.set(result.src, Promise.resolve(file ?? null));
        } else problem = result?.message ?? T.pictureNotPasted;
      }),
    );
    if (problem) toast({ variant: "error", title: problem });
    return {
      ...clip,
      files,
      marks: clip.marks.flatMap((s) => {
        if (s.kind !== "image" || !missing.includes(s.src)) return [s];
        const src = stored.get(s.src);
        return src ? [{ ...s, src }] : [];
      }),
    };
  };

  const paste = () => {
    if (!clipboard || !display) return;
    // A redaction only means something on a picture, and a picture on a page or in a drawing.
    const marks = clipboard.marks.filter((s) =>
      picture ? s.kind !== "image" : s.kind !== "redact",
    );
    if (marks.length === 0 || !hasRoom(marks.length)) return;
    const clip = { ...clipboard, marks };
    const here = new Set(markup.shapes.flatMap((s) => (s.kind === "image" ? [s.src] : [])));
    const missing = [
      ...new Set(marks.flatMap((s) => (s.kind === "image" && !here.has(s.src) ? [s.src] : []))),
    ];
    if (missing.length === 0) place(clip);
    else void withOwnPictures(clip, missing).then((own) => placeNow.current?.(own));
  };

  const orderSelected = (order: MarkOrder) => {
    if (chosen.length > 0)
      commit({ ...markup, shapes: reorderMarks(markup.shapes, chosenIds, order) });
  };

  // ── Several marks as one ──

  const units = unitsOf(markup.shapes, chosenIds).length;
  const pair = joinablePair(chosen);
  const arrange = {
    /** One mark (or group) alone lines up on the surface's sides. */
    canAlign: units > 0,
    canSpace: units > 2,
    canGroup: chosen.length > 1 && !isOneGroup(chosen),
    canUngroup: chosen.some((s) => s.group),
    canJoin: pair !== null,
    canTurn: chosen.length > 1 || (selected !== null && turnHandle(chosen) !== null),
    align: (how: Alignment) => {
      if (out) commit({ ...markup, shapes: alignMarks(markup.shapes, chosenIds, how, out) });
    },
    space: (axis: "across" | "down") => {
      if (out) commit({ ...markup, shapes: spaceMarks(markup.shapes, chosenIds, axis, out) });
    },
    group: () => {
      if (chosen.length < 2) return;
      commit({ ...markup, shapes: groupMarks(markup.shapes, chosenIds, markId()) });
      announce(T.arrange.grouped(chosen.length));
    },
    ungroup: () => {
      if (!chosen.some((s) => s.group)) return;
      commit({ ...markup, shapes: ungroupMarks(markup.shapes, chosenIds) });
      announce(T.arrange.ungrouped);
    },
    turn: (degrees: number) => {
      if (out && chosen.length > 0)
        commit({ ...markup, shapes: turnMarks(markup.shapes, chosenIds, degrees, out) });
    },
    join: (route: LineRoute) => {
      if (!pair || !out) return;
      // From the one picked first to the other.
      const [a, b] =
        selectedIds.indexOf(pair[0].id) <= selectedIds.indexOf(pair[1].id)
          ? pair
          : [pair[1], pair[0]];
      const line = joinMarks(a, b, look(), { route, heads: "end" }, out);
      if (line) addMark({ ...line, ...(jump ? { jump } : {}) } as MarkupShape);
    },
  };

  const setLineJump = (next: LineJump | null) => {
    setJump(next);
    changeSelected((s) => (s.kind === "line" ? { ...s, jump: next ?? undefined } : s));
  };

  const focusCanvas = () => requestAnimationFrame(() => canvasRef.current?.focus());

  const pickTool = (next: MarkupTool) => {
    setTool(next);
    options.onPickTool?.(next);
    if (next === "shape" || next === "line") setLastGallery(next);
    if (next !== "select") setSelectedId(null);
  };

  /**
   * A choice from the gallery. A shape or a line picked while one of its sort is selected changes
   * that mark (a box into a cloud, an arrow into an elbow); otherwise it becomes the tool.
   * `fresh` always makes it the tool: the choice was to put a new one in.
   */
  const pickFromGallery = (item: GalleryItem, fresh = false) => {
    rememberRecent(item.key);
    if (item.type === "tool") {
      pickTool(item.tool);
    } else if (item.type === "shape") {
      setShapeItem(item);
      setLastGallery("shape");
      if (!fresh && selected?.kind === "shape")
        changeSelected((s) => ({ ...s, shape: item.shape }) as MarkupShape);
      else pickTool("shape");
    } else {
      setLineItem(item);
      setLastGallery("line");
      if (!fresh && selected?.kind === "line")
        changeSelected((s) => ({ ...s, route: item.route, heads: item.heads }) as MarkupShape);
      else pickTool("line");
    }
    focusCanvas();
  };

  const pointAt = (event: { clientX: number; clientY: number }) => {
    const box = canvasRef.current!.getBoundingClientRect();
    const fx = (event.clientX - box.left) / box.width;
    const fy = (event.clientY - box.top) / box.height;
    return { fx, fy, px: fx * (out?.width ?? 1), py: fy * (out?.height ?? 1) };
  };
  const context = () => canvasRef.current?.getContext("2d") ?? null;

  const editText = (shape: MarkupShape) => {
    if (shape.kind === "shape") setTyping({ mode: "shape", id: shape.id, text: shape.text });
    else if (shape.kind === "text")
      setTyping({ mode: "label", x: shape.x, y: shape.y, id: shape.id, text: shape.text });
    else if (shape.kind === "line")
      setTyping({ mode: "line", id: shape.id, text: shape.text ?? "" });
  };

  const commitText = () => {
    if (!typing) return;
    setTyping(null);
    if (typing.mode === "line") {
      const text = typing.text.trim().slice(0, MARKUP_TEXT_MAX) || undefined;
      const before = markup.shapes.find((s) => s.id === typing.id);
      if (before?.kind === "line" && before.text !== text)
        commit({
          ...markup,
          shapes: markup.shapes.map((s) =>
            s.id === typing.id && s.kind === "line" ? { ...s, text } : s,
          ),
        });
      focusCanvas();
      return;
    }
    if (typing.mode === "shape") {
      const text = typing.text.slice(0, MARKUP_SHAPE_TEXT_MAX).trim();
      commit({
        ...markup,
        shapes: markup.shapes.map((s) =>
          s.id === typing.id && s.kind === "shape" ? { ...s, text } : s,
        ),
      });
      focusCanvas();
      return;
    }
    const text = typing.text.trim().slice(0, MARKUP_TEXT_MAX);
    if (typing.id) {
      commit({
        ...markup,
        shapes: text
          ? markup.shapes.map((s) => (s.id === typing.id && s.kind === "text" ? { ...s, text } : s))
          : markup.shapes.filter((s) => s.id !== typing.id),
      });
    } else if (text) {
      addMark({ kind: "text", ...look(), x: typing.x, y: typing.y, text }, false);
    }
    focusCanvas();
  };

  /** The connection point a line's end would snap to at (px, py), never the line's other shape. */
  const snapAt = (px: number, py: number, other?: string) =>
    out
      ? siteNear(
          markup.shapes.filter((s) => s.id !== other),
          px,
          py,
          out,
          SNAP_REACH * pixelRatio,
        )
      : null;

  /** The shape under the pointer that a line could be led to: its points show. */
  const shapeForSites = (px: number, py: number, other?: string): string | null => {
    if (!out) return null;
    const near = snapAt(px, py, other);
    if (near) return near.id;
    const hit = shapeAt(markup.shapes, px, py, out, context());
    return hit && isJoinable(hit) && hit.id !== other ? hit.id : null;
  };

  /** A line started from a connection point, in the line style last picked in the gallery. */
  const startLine = (
    event: PointerLike,
    from: { id: string; site: MarkupSite; x: number; y: number },
  ) => {
    const spec = specFor("line") ?? { kind: "line" as const, route: "straight", heads: "end" };
    if (spec.kind !== "line" || !out) return;
    const at = { x: from.x, y: from.y };
    const end: End = { id: from.id, site: from.site };
    const shape = { ...draggedShape(spec, look(), at, at, out), from: end } as MarkupShape;
    canvasRef.current?.setPointerCapture(event.pointerId);
    setSelectedId(null);
    setGesture({ kind: "draw", shape, spec, x0: from.x, y0: from.y, from: end });
  };

  /** What a press at (px, py) takes hold of on the marks picked, before any other mark. */
  const gripAt = (px: number, py: number) => {
    if (!out || chosen.length === 0) return null;
    const site =
      selected && isJoinable(selected)
        ? siteNear([selected], px, py, out, SITE_REACH * pixelRatio)
        : null;
    if (site) return { kind: "site" as const, site };
    const near = (h: { x: number; y: number }) =>
      Math.hypot(px - h.x, py - h.y) <= HANDLE_REACH * pixelRatio;
    const turning = turnHandle(chosen);
    if (turning && near(turning)) return { kind: "turn" as const, turning };
    if (selected) {
      const pad = selected.kind === "line" ? 0 : HANDLE_PAD * pixelRatio;
      const handle = handleAt(selected, px, py, out, HANDLE_REACH * pixelRatio, pad);
      return handle ? { kind: "resize" as const, handle, mark: selected } : null;
    }
    const corner = groupHandles(chosen).find(near);
    return corner ? { kind: "size" as const, handle: corner.id } : null;
  };

  /** Whether a press there is for the marks, not for what lies under them. */
  const claims = (event: { clientX: number; clientY: number }): boolean => {
    if (!out || !canvasRef.current) return false;
    const { px, py } = pointAt(event);
    return gripAt(px, py) !== null || shapeAt(markup.shapes, px, py, out, context()) !== null;
  };

  /** A pointer kept on a page: within its sides and under its top. */
  const onSurface = (fx: number, fy: number): [number, number] =>
    options.keepInside ? [Math.min(1, Math.max(0, fx)), Math.max(0, fy)] : [fx, fy];

  const onPointerDown = (event: PointerLike) => {
    if (!out || event.button !== 0) return;
    if (typing) commitText();
    const { fx, fy, px, py } = pointAt(event);
    // The selected mark comes first, whatever the tool: a connection point leads a line out of
    // it, a handle resizes it.
    const grip = gripAt(px, py);
    if (grip) {
      if (grip.kind === "site") {
        startLine(event, grip.site);
        return;
      }
      canvasRef.current?.setPointerCapture(event.pointerId);
      if (grip.kind === "turn") {
        const { cx, cy } = grip.turning;
        const start = Math.atan2(py - cy, px - cx);
        setGesture({ kind: "turn", ids: chosenIds, cx, cy, start, degrees: 0 });
      } else if (grip.kind === "size") {
        setGesture({ kind: "size", ids: chosenIds, handle: grip.handle, px, py });
      } else {
        const at = handlesOf(grip.mark, out).find((h) => h.id === grip.handle)!;
        setGesture({
          kind: "resize",
          id: grip.mark.id,
          handle: grip.handle,
          shape: grip.mark,
          ox: fx - at.x / out.width,
          oy: fy - at.y / out.height,
        });
      }
      return;
    }
    if (tool === "select") {
      const hit = shapeAt(markup.shapes, px, py, out, context());
      const adding = event.shiftKey || event.ctrlKey || event.metaKey;
      if (hit && adding) {
        // Shift or Ctrl and a click puts a mark (and its group) in the pick, or takes it out.
        const its = withGroups(markup.shapes, [hit.id]);
        const next = chosenIds.includes(hit.id)
          ? selectedIds.filter((id) => !its.includes(id))
          : [...selectedIds, ...its];
        setSelectedIds(next);
        announce(T.picked(next.length));
        return;
      }
      canvasRef.current?.setPointerCapture(event.pointerId);
      if (!hit) {
        const kept = adding ? [...chosenIds] : [];
        setSelectedIds(kept);
        setGesture({ kind: "band", x0: fx, y0: fy, x1: fx, y1: fy, kept });
        return;
      }
      const among = chosen.length > 1 && chosenIds.includes(hit.id);
      if (!among) selectMark(hit);
      setGesture({
        kind: "move",
        ids: among ? chosenIds : withGroups(markup.shapes, [hit.id]),
        x0: fx,
        y0: fy,
        dx: 0,
        dy: 0,
        pick: among ? hit.id : undefined,
      });
      return;
    }
    if (!hasRoom(1)) return;
    setSelectedId(null);
    if (tool === "text") {
      // The press must not go on to focus the surface: that would take focus from the new text
      // box at once, closing it empty, and the words typed would land on the shortcuts.
      event.preventDefault();
      setTyping({ mode: "label", x: fx, y: fy, id: null, text: "" });
      return;
    }
    if (tool === "step") {
      addMark({ kind: "step", ...look(), x: fx, y: fy, n: nextStep(markup.shapes) }, false);
      return;
    }
    const spec = specFor(tool);
    if (!spec) return;
    // A line started on a shape's connection point is held to it.
    const site = spec.kind === "line" ? snapAt(px, py) : null;
    if (site) {
      startLine(event, site);
      return;
    }
    const shape: MarkupShape = isDragSpec(spec)
      ? draggedShape(spec, look(), { x: fx, y: fy }, { x: fx, y: fy }, out)
      : { kind: "pen", ...look(), highlight: spec.kind === "highlight", points: [fx, fy] };
    canvasRef.current?.setPointerCapture(event.pointerId);
    setGesture({ kind: "draw", shape, spec, x0: fx, y0: fy });
  };

  const onPointerMove = (event: PointerLike) => {
    if (!out) return;
    const at = pointAt(event);
    const { px, py } = at;
    const [fx, fy] = gesture ? onSurface(at.fx, at.fy) : [at.fx, at.fy];
    if (!gesture) {
      // The pointer says what a press would do: lead a line out of a connection point, resize at
      // a handle, move over a mark; with the line tool, a shape shows where a line can hold.
      const grip = gripAt(px, py);
      const site = grip?.kind === "site" ? grip.site : null;
      const next =
        grip?.kind === "site"
          ? "cursor-crosshair"
          : grip?.kind === "turn"
            ? "cursor-grab"
            : grip
              ? HANDLE_CURSORS[grip.handle]
              : tool === "select" && shapeAt(markup.shapes, px, py, out, context())
                ? "cursor-move"
                : null;
      if (next !== hoverCursor) setHoverCursor(next);
      const showSites = tool === "line" ? shapeForSites(px, py) : null;
      if (showSites !== sitesFor) setSitesFor(showSites);
      const hot = tool === "line" ? snapAt(px, py) : site;
      if (hot?.x !== snap?.x || hot?.y !== snap?.y) setSnap(hot ? { x: hot.x, y: hot.y } : null);
      return;
    }
    if (gesture.kind === "move") {
      // Shift keeps a move level or upright.
      let [dx, dy] = [at.fx - gesture.x0, at.fy - gesture.y0];
      if (event.shiftKey) {
        if (Math.abs(dx) * out.width >= Math.abs(dy) * out.height) dy = 0;
        else dx = 0;
      }
      setGesture({ ...gesture, dx, dy });
      return;
    }
    if (gesture.kind === "band") {
      setGesture({ ...gesture, x1: fx, y1: fy });
      const [left, right] = [Math.min(gesture.x0, fx), Math.max(gesture.x0, fx)];
      const [top, bottom] = [Math.min(gesture.y0, fy), Math.max(gesture.y0, fy)];
      const caught = markup.shapes.filter((s) => {
        const b = turnedBounds(s, out);
        return (
          b.x >= left * out.width &&
          b.y >= top * out.height &&
          b.x + b.w <= right * out.width &&
          b.y + b.h <= bottom * out.height
        );
      });
      setSelectedIds(withGroups(markup.shapes, [...gesture.kept, ...caught.map((s) => s.id)]));
      return;
    }
    if (gesture.kind === "turn") {
      const now = Math.atan2(py - gesture.cy, px - gesture.cx);
      let degrees = ((now - gesture.start) * 180) / Math.PI;
      const base = selected ? angleOf(selected) : 0;
      // Upright and level catch the turn; Shift goes by steps.
      const full = base + degrees;
      const square = Math.round(full / 90) * 90;
      if (event.shiftKey) degrees = Math.round(full / TURN_STEP) * TURN_STEP - base;
      else if (Math.abs(full - square) < 3) degrees = square - base;
      setGesture({ ...gesture, degrees });
      return;
    }
    if (gesture.kind === "size") {
      setGesture({ ...gesture, px: fx * out.width, py: fy * out.height });
      return;
    }
    if (gesture.kind === "resize") {
      const original = markup.shapes.find((s) => s.id === gesture.id);
      if (!original) return;
      let shape = dragHandle(
        original,
        gesture.handle,
        ...onSurface(at.fx - gesture.ox, at.fy - gesture.oy),
        out,
      );
      // A line's end dragged onto a connection point holds to it; dragged off, it lets go.
      if (shape.kind === "line" && (gesture.handle === "start" || gesture.handle === "end")) {
        const atStart = gesture.handle === "start";
        const other = atStart ? shape.to?.id : shape.from?.id;
        const hold = snapAt(px, py, other);
        const end = hold ? { id: hold.id, site: hold.site } : undefined;
        shape = atStart
          ? { ...shape, from: end, ...(hold ? { x1: hold.x, y1: hold.y } : {}) }
          : { ...shape, to: end, ...(hold ? { x2: hold.x, y2: hold.y } : {}) };
        setSitesFor(shapeForSites(px, py, other));
        setSnap(hold ? { x: hold.x, y: hold.y } : null);
      }
      setGesture({ ...gesture, shape });
      return;
    }
    const s = gesture.shape;
    const spec = gesture.spec;
    let shape: MarkupShape = s;
    if (s.kind === "pen") {
      const lx = s.points.at(-2)!;
      const ly = s.points.at(-1)!;
      if (Math.hypot(fx - lx, fy - ly) > 0.002) shape = { ...s, points: [...s.points, fx, fy] };
    } else if (isDragSpec(spec)) {
      // A line being drawn snaps its end to a connection point it comes near.
      const hold = spec.kind === "line" ? snapAt(px, py, gesture.from?.id) : null;
      shape = draggedShape(
        spec,
        { id: s.id, colour: s.colour, width: s.width },
        { x: gesture.x0, y: gesture.y0 },
        hold ?? { x: fx, y: fy },
        out,
        event.shiftKey,
      );
      if (shape.kind === "line") {
        shape = {
          ...shape,
          ...(jump ? { jump } : {}),
          from: gesture.from,
          to: hold ? { id: hold.id, site: hold.site } : undefined,
        };
        setSitesFor(shapeForSites(px, py, gesture.from?.id));
        setSnap(hold ? { x: hold.x, y: hold.y } : null);
      }
    }
    setGesture({ ...gesture, shape });
  };

  const onPointerUp = () => {
    if (!gesture || !out || !display) return;
    setGesture(null);
    setSitesFor(null);
    setSnap(null);
    if (gesture.kind === "move") {
      const far = Math.hypot(gesture.dx * display.width, gesture.dy * display.height);
      if (far >= 2)
        commit({
          ...markup,
          shapes: moveMarks(
            markup.shapes,
            gesture.ids,
            ...inside(gesture.ids, gesture.dx, gesture.dy),
          ),
        });
      else if (gesture.pick) selectMark(markup.shapes.find((s) => s.id === gesture.pick) ?? null);
      return;
    }
    if (gesture.kind === "band") {
      if (chosen.length > 1) announce(T.picked(chosen.length));
      return;
    }
    if (gesture.kind === "turn") {
      if (gesture.degrees !== 0)
        commit({ ...markup, shapes: turnMarks(markup.shapes, gesture.ids, gesture.degrees, out) });
      return;
    }
    if (gesture.kind === "size") {
      commit({
        ...markup,
        shapes: sizeMarks(markup.shapes, gesture.ids, gesture.handle, gesture.px, gesture.py, out),
      });
      return;
    }
    if (gesture.kind === "resize") {
      commit({
        ...markup,
        shapes: markup.shapes.map((s) => (s.id === gesture.id ? gesture.shape : s)),
      });
      return;
    }
    const s = gesture.shape;
    if (s.kind === "pen") {
      addMark({ ...s, points: thinPoints(s.points, MARKUP_PEN_POINTS_MAX) }, false);
      return;
    }
    const b = shapeBounds(s, out);
    if (Math.max(b.w, b.h) >= 6 * pixelRatio) {
      addMark(s);
      const held = s.kind === "line" ? markup.shapes.find((m) => m.id === s.to?.id) : undefined;
      if (held) announce(T.connected(kindName(held)));
      return;
    }
    // A click without a drag places a shape at its usual size there, as office apps do.
    if (s.kind === "shape") {
      const w = 120 / display.width;
      const h = 90 / display.height;
      let [x, y] = [gesture.x0 - w / 2, gesture.y0 - h / 2];
      if (options.keepInside) [x, y] = [Math.min(1 - w, Math.max(0, x)), Math.max(0, y)];
      addMark({ ...s, x, y, w, h });
    }
  };

  const onPointerLeave = () => {
    setHoverCursor(null);
    if (!gesture) {
      setSitesFor(null);
      setSnap(null);
    }
  };

  /** A right-click: the menu for the mark under the pointer, which it selects, or the surface's. */
  const onContextMenu = (event: MouseEvent | React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (!out || gesture) return;
    if (typing) commitText();
    const { px, py } = pointAt(event);
    const hit = shapeAt(markup.shapes, px, py, out, context());
    // On one of several picked, the menu is for them all.
    if (!hit || !chosenIds.includes(hit.id)) selectMark(hit);
    setMenu({ x: event.clientX, y: event.clientY, id: hit?.id ?? null });
  };

  const onDoubleClick = (event: { clientX: number; clientY: number }) => {
    if (!out) return;
    const { px, py } = pointAt(event);
    const hit = shapeAt(markup.shapes, px, py, out, context());
    if (hit && (hit.kind === "text" || hit.kind === "shape" || hit.kind === "line")) {
      selectMark(hit);
      editText(hit);
    }
  };

  /**
   * Escape backs out one step at a time: the gallery, the words being typed, the drag under way,
   * the selected mark. False when there was nothing left to back out of, so the host goes on
   * (closes the editor, or leaves the drawing for the text).
   */
  const escape = (): boolean => {
    if (galleryOpen || menu) return true;
    if (typing) {
      setTyping(null);
      focusCanvas();
      return true;
    }
    if (gesture) {
      setGesture(null);
      return true;
    }
    if (chosen.length > 0) {
      setSelectedId(null);
      return true;
    }
    if (options.oneShot && tool !== "select") {
      setTool("select");
      return true;
    }
    return false;
  };

  const turn = (next: ImageMarkup) => {
    setSelectedId(null);
    commit(next);
  };

  const turnPicture = (clockwise: boolean) =>
    turn(
      rotateMarkup(markup, clockwise, out ? { width: out.height, height: out.width } : undefined),
    );
  const flipPicture = () => turn(flipMarkup(markup, out ?? undefined));

  const clear = () => {
    setSelectedId(null);
    commit({ ...markup, shapes: [] });
  };

  /** Opens the menu for the selected mark (or the surface) over it, as Shift+F10 does. */
  const openMenuFromKeys = () => {
    const canvas = canvasRef.current;
    if (!canvas || !out) return;
    const box = canvas.getBoundingClientRect();
    const b = boundsOfAll(chosen, out);
    setMenu({
      x: box.left + (b ? (b.x + b.w / 2) / pixelRatio : box.width / 2),
      y: box.top + (b ? (b.y + b.h / 2) / pixelRatio : box.height / 2),
      id: chosen[0]?.id ?? null,
    });
  };

  /** The tool's mark placed by a key: on a tall page, in the middle of what is on screen. */
  const placedHere = (spec: MarkSpec): MarkupShape => {
    const mark = placedShape(spec, look(), markup.shapes);
    const at = options.centre?.();
    if (!at || !display) return mark;
    const o = (markup.shapes.length % 6) * 16;
    const sized = scaleMarks([mark], per.x * 0.6, per.y * 0.6)[0]!;
    const box = shapeBounds(sized, display);
    const dx = at.x + (o - box.x - box.w / 2) / display.width;
    const dy = at.y + (o - box.y - box.h / 2) / display.height;
    return mapPoints(sized, ([x, y]) => [x + dx, y + dy]);
  };

  /**
   * The board without a mouse, for a key pressed where the host says the board has the keys, but
   * not in a text box, the open gallery or a menu: V select, S the shapes gallery, A arrow, L
   * line, R rectangle, O oval, P pen, H highlight, T text, N step, X redact; colours 1–6, sizes [
   * and ], F flips, Ctrl+[ and Ctrl+] turn (a picture), Ctrl+Z / Ctrl+Y undo and redo, Ctrl+X / C
   * / V cut, copy and paste, Ctrl+D duplicates, Ctrl+up and down (with Shift, to the end)
   * restack, Ctrl+A picks every mark, Ctrl+G groups, Ctrl+Shift+G ungroups, Alt+[ and Alt+] turn the
   * marks picked, Ctrl+S saves, Delete removes the selected mark, Shift+F10 opens its menu. On the
   * surface: Tab and Shift+Tab go through the marks, arrow keys move the selected one (Shift: ten
   * times as far), Alt+arrows resize it, Enter places the tool's mark in the middle, and Enter or
   * F2 on a shape or label types into it.
   */
  const handleKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || menu) return;
    const target = event.target as HTMLElement;
    if (target.closest('input, select, textarea, [role="menu"]') || target.isContentEditable)
      return;
    const key = event.key;
    const lower = key.toLowerCase();
    const mod = event.ctrlKey || event.metaKey;
    const onCanvas = target === canvasRef.current;
    const done = () => {
      event.preventDefault();
      event.stopPropagation();
    };

    if ((key === "F10" && event.shiftKey) || key === "ContextMenu") {
      done();
      openMenuFromKeys();
      return;
    }
    if (mod) {
      const order = ORDER_KEYS[key];
      if (order && chosen.length > 0) {
        done();
        orderSelected(order[event.shiftKey ? 1 : 0]);
      } else if (lower === "z") {
        done();
        if (event.shiftKey) redo();
        else undo();
      } else if (lower === "y") {
        done();
        redo();
      } else if (lower === "s" && options.onSave) {
        done();
        options.onSave();
      } else if (lower === "d" && chosen.length > 0) {
        done();
        duplicateSelected();
      } else if (lower === "c" && chosen.length > 0) {
        done();
        copySelected();
      } else if (lower === "x" && chosen.length > 0) {
        done();
        cutSelected();
      } else if (lower === "a" && onCanvas && markup.shapes.length > 0) {
        done();
        selectMarks(markup.shapes.map((s) => s.id));
      } else if (lower === "g" && chosen.length > 0) {
        done();
        if (event.shiftKey) arrange.ungroup();
        else if (arrange.canGroup) arrange.group();
      } else if (lower === "v" && clipboard) {
        done();
        paste();
      } else if (picture && (event.code === "BracketLeft" || event.code === "BracketRight")) {
        done();
        turnPicture(event.code === "BracketRight");
      }
      return;
    }
    if (event.altKey && (event.code === "BracketLeft" || event.code === "BracketRight")) {
      if (!arrange.canTurn) return;
      done();
      arrange.turn(event.code === "BracketRight" ? TURN_STEP : -TURN_STEP);
      return;
    }

    const step = event.shiftKey ? NUDGE_FAR : NUDGE;
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    if (key in arrows && chosen.length > 0 && onCanvas) {
      done();
      const [dx, dy] = [arrows[key]![0] * per.x, arrows[key]![1] * per.y];
      if (event.altKey) changeSelected((s) => resizeShape(s, dx, dy));
      else
        commit({
          ...markup,
          shapes: moveMarks(markup.shapes, chosenIds, ...inside(chosenIds, dx, dy)),
        });
      return;
    }
    if (key === "Tab" && onCanvas && markup.shapes.length > 0) {
      const shapes = markup.shapes;
      const index = event.shiftKey
        ? shapes.findIndex((s) => chosenIds.includes(s.id))
        : shapes.findLastIndex((s) => chosenIds.includes(s.id));
      const next = event.shiftKey ? index - 1 : index + 1;
      // Past either end, Tab leaves the surface for the buttons as usual.
      if (index !== -1 && (next < 0 || next >= shapes.length)) {
        setSelectedId(null);
        return;
      }
      done();
      selectMark(shapes[index === -1 ? (event.shiftKey ? shapes.length - 1 : 0) : next]!, true);
      return;
    }
    if ((key === "Enter" || key === "F2") && onCanvas) {
      done();
      if (
        selected &&
        (selected.kind === "shape" || selected.kind === "text" || selected.kind === "line")
      ) {
        editText(selected);
      } else if (key === "F2") {
        return;
      } else if (tool === "text") {
        setTyping({
          mode: "label",
          ...(options.centre?.() ?? { x: 0.4, y: 0.45 }),
          id: null,
          text: "",
        });
      } else {
        const spec = specFor(tool);
        if (spec) addMark(placedHere(spec));
        else if (markup.shapes.length === 0) announce(T.noMarks);
      }
      return;
    }
    if ((key === "Delete" || key === "Backspace") && chosen.length > 0) {
      done();
      removeSelected();
      return;
    }
    // A plain letter or number on a button is still a shortcut; Space and Enter press the button.
    if (event.altKey || event.shiftKey) return;
    if (key === "[" || key === "]") {
      done();
      restyle({ width: Math.min(3, Math.max(1, width + (key === "]" ? 1 : -1))) });
    } else if (/^[1-6]$/.test(key)) {
      done();
      restyle({ colour: MARKUP_COLOURS[Number(key) - 1]! });
    } else if (lower === "f" && picture) {
      done();
      flipPicture();
    } else if (lower === "s") {
      done();
      setGalleryOpen(true);
    } else if (GALLERY_KEYS[lower]) {
      done();
      const item = galleryItem(GALLERY_KEYS[lower]!);
      if (item?.type === "shape") {
        setShapeItem(item);
        pickTool("shape");
      } else if (item?.type === "line") {
        setLineItem(item);
        pickTool("line");
      }
      focusCanvas();
    } else {
      const picked = (Object.keys(BUTTON_KEYS) as ButtonTool[]).find(
        (t) => BUTTON_KEYS[t].toLowerCase() === lower && (picture || t !== "redact"),
      );
      if (picked) {
        done();
        pickTool(picked);
        focusCanvas();
      }
    }
  };

  return {
    options,
    markup,
    shown,
    shownMarkup,
    display,
    out,
    pixelRatio,
    tool,
    setTool,
    shapeItem,
    lineItem,
    lastGallery,
    galleryOpen,
    setGalleryOpen,
    recent,
    colour,
    width,
    fill,
    redactStyle,
    selected,
    chosen,
    selectedId,
    setSelectedId,
    selectMark,
    arrange,
    jump,
    setLineJump,
    claims,
    gesture,
    setGesture,
    hoverCursor,
    typing,
    setTyping,
    menu,
    setMenu,
    clipboard,
    attachCanvas,
    restyle,
    changeSelected,
    addMark,
    addMarks,
    removeSelected,
    duplicateSelected,
    copySelected,
    cutSelected,
    paste,
    orderSelected,
    pickTool,
    pickFromGallery,
    editText,
    commitText,
    focusCanvas,
    undo,
    redo,
    turn,
    turnPicture,
    flipPicture,
    clear,
    escape,
    handleKey,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerLeave,
    onContextMenu,
    onDoubleClick,
  };
}

/**
 * The board's toolbar: the tools and the Shapes gallery, the colours, sizes and fills, then undo,
 * redo, (for a picture) turning and flipping, duplicate and delete. Each control shows its name and
 * key on hover (ADR-0042, ADR-0087). `trailing` adds the host's own controls at the end.
 */
export function MarkupTools({
  board,
  trailing,
  className = "",
}: {
  board: MarkupBoard;
  trailing?: ReactNode;
  className?: string;
}) {
  const { tool, selected, options } = board;
  const picture = options.picture;
  const galleryActive = tool === "shape" || tool === "line";
  const galleryCurrent =
    tool === "line" || (tool !== "shape" && board.lastGallery === "line")
      ? board.lineItem
      : board.shapeItem;
  const showFill = tool === "shape" || board.chosen.some((s) => s.kind === "shape");
  const shownFill = selected?.kind === "shape" ? selected.fill : board.fill;
  const showRedactStyle = picture && (tool === "redact" || selected?.kind === "redact");
  const shownRedact = selected?.kind === "redact" ? selected.style : board.redactStyle;
  const buttons = BUTTON_TOOLS.filter((t) => picture || t !== "redact");
  const toolbarRef = useRef<HTMLDivElement>(null);

  const toolButton = (t: ButtonTool) => (
    <button
      key={t}
      type="button"
      aria-pressed={tool === t}
      aria-label={T.tool[t]}
      aria-keyshortcuts={BUTTON_KEYS[t]}
      data-testid={`markup-tool-${t}`}
      onClick={() => board.pickTool(t)}
      className={segmentItem(tool === t)}
    >
      <MarkupIcon>{TOOL_ICONS[t]}</MarkupIcon>
      <span className="hidden xl:inline" aria-hidden="true">
        {T.tool[t]}
      </span>
    </button>
  );

  return (
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label={T.tools}
      className={`relative flex flex-wrap items-center gap-2 ${className}`}
    >
      <ToolbarHint toolbar={toolbarRef} controlOf={hintedControl} />
      <div className={segment} role="group" aria-label={T.tools}>
        {toolButton("select")}
        <ShapeGallery
          current={galleryCurrent}
          active={galleryActive}
          recent={board.recent}
          open={board.galleryOpen}
          onOpenChange={board.setGalleryOpen}
          onPick={board.pickFromGallery}
          shortcuts={GALLERY_SHORTCUTS}
          className={segmentItem(galleryActive)}
        />
        {buttons.map(toolButton)}
      </div>

      <div className="flex items-center gap-1" role="radiogroup" aria-label={T.colour}>
        {MARKUP_COLOURS.map((c, i) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={board.colour === c}
            aria-label={T.colours[c]}
            aria-keyshortcuts={String(i + 1)}
            data-testid={`markup-colour-${c}`}
            onClick={() => board.restyle({ colour: c })}
            className={`size-6 rounded-full border transition-shadow ${
              board.colour === c ? "ring-2 ring-accent ring-offset-2 ring-offset-surface" : ""
            } ${c === "white" ? "border-line-strong" : "border-transparent"}`}
            style={{ backgroundColor: MARKUP_HEX[c] }}
          />
        ))}
      </div>

      <div className={segment} role="radiogroup" aria-label={T.size}>
        {MARKUP_WIDTHS.map((w) => (
          <button
            key={w}
            type="button"
            role="radio"
            aria-checked={board.width === w}
            onClick={() => board.restyle({ width: w })}
            className={segmentItem(board.width === w)}
          >
            {T.sizes[w]}
          </button>
        ))}
      </div>

      {showFill ? (
        <div className={segment} role="radiogroup" aria-label={T.fill}>
          {MARKUP_FILLS.map((f) => (
            <button
              key={f}
              type="button"
              role="radio"
              aria-checked={shownFill === f}
              data-testid={`markup-fill-${f}`}
              onClick={() => board.restyle({ fill: f })}
              className={segmentItem(shownFill === f)}
            >
              {T.fills[f]}
            </button>
          ))}
        </div>
      ) : null}

      {showRedactStyle ? (
        <div className={segment} role="radiogroup" aria-label={T.redactStyle}>
          {(["solid", "pixelate"] as const).map((style) => (
            <button
              key={style}
              type="button"
              role="radio"
              aria-checked={shownRedact === style}
              onClick={() => board.restyle({ style })}
              className={segmentItem(shownRedact === style)}
            >
              {T.redactStyles[style]}
            </button>
          ))}
        </div>
      ) : null}

      {tool === "line" || board.chosen.some((s) => s.kind === "line") ? (
        <LineMenu board={board} />
      ) : null}
      {board.chosen.length > 0 ? <ArrangeMenu board={board} /> : null}

      <div className="ml-auto flex items-center gap-0.5">
        <button
          type="button"
          aria-label={T.undo}
          aria-keyshortcuts="Control+Z"
          disabled={!options.canUndo}
          onClick={board.undo}
          className={markupIconButton}
        >
          <MarkupIcon>
            <path d="M9 14L4 9l5-5" />
            <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
          </MarkupIcon>
        </button>
        <button
          type="button"
          aria-label={T.redo}
          aria-keyshortcuts="Control+Y"
          disabled={!options.canRedo}
          onClick={board.redo}
          className={markupIconButton}
        >
          <MarkupIcon>
            <path d="M15 14l5-5-5-5" />
            <path d="M20 9H10a6 6 0 0 0 0 12h3" />
          </MarkupIcon>
        </button>
        {picture ? (
          <>
            <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
            <button
              type="button"
              aria-label={T.rotateLeft}
              aria-keyshortcuts="Control+["
              data-testid="markup-rotate-left"
              onClick={() => board.turnPicture(false)}
              className={markupIconButton}
            >
              <MarkupIcon>
                <path d="M3 12a9 9 0 1 0 3-6.7" />
                <polyline points="3 3 3 9 9 9" />
              </MarkupIcon>
            </button>
            <button
              type="button"
              aria-label={T.rotateRight}
              aria-keyshortcuts="Control+]"
              data-testid="markup-rotate-right"
              onClick={() => board.turnPicture(true)}
              className={markupIconButton}
            >
              <MarkupIcon>
                <path d="M21 12a9 9 0 1 1-3-6.7" />
                <polyline points="21 3 21 9 15 9" />
              </MarkupIcon>
            </button>
            <button
              type="button"
              aria-label={T.flip}
              aria-keyshortcuts="F"
              onClick={() => board.flipPicture()}
              className={markupIconButton}
            >
              <MarkupIcon>
                <line x1="12" y1="3" x2="12" y2="21" strokeDasharray="2 2" />
                <path d="M9 7L4 17h5z" />
                <path d="M15 7l5 10h-5z" />
              </MarkupIcon>
            </button>
          </>
        ) : null}
        <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
        <button
          type="button"
          aria-label={T.duplicate}
          aria-keyshortcuts="Control+D"
          data-testid="markup-duplicate"
          disabled={board.chosen.length === 0}
          onClick={board.duplicateSelected}
          className={markupIconButton}
        >
          <MarkupIcon>
            <rect x="9" y="9" width="12" height="12" rx="2" />
            <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
          </MarkupIcon>
        </button>
        <button
          type="button"
          aria-label={T.deleteMark}
          aria-keyshortcuts="Delete"
          data-testid="markup-delete"
          disabled={board.chosen.length === 0}
          onClick={board.removeSelected}
          className={`${markupIconButton} hover:text-danger`}
        >
          <MarkupIcon>
            <polyline points="3 6 5 6 21 6" />
            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
          </MarkupIcon>
        </button>
        <button
          type="button"
          data-testid="markup-clear"
          disabled={board.markup.shapes.length === 0}
          onClick={board.clear}
          className={buttonClass("ghost", "mini")}
        >
          {T.clear}
        </button>
        {trailing}
      </div>
    </div>
  );
}

/** The kinds of jump, and none. */
const JUMP_CHOICES = [null, ...LINE_JUMPS] as const;

/** The line picked, or the next one: its words, and how it gets over the lines it crosses. */
function LineMenu({ board }: { board: MarkupBoard }) {
  const line = board.selected?.kind === "line" ? board.selected : null;
  const jump = line ? (line.jump ?? null) : board.jump;
  return (
    <Menu
      label={T.arrange.line}
      trigger={T.arrange.line}
      triggerClassName={buttonClass("secondary", "mini")}
      testId="markup-line-menu"
      align="start"
    >
      {line ? (
        <>
          <MenuButton
            testId="markup-line-text"
            shortcut={{ label: "F2", keys: "F2" }}
            onClick={() => requestAnimationFrame(() => board.editText(line))}
          >
            {line.text ? T.menu.editText : T.arrange.addText}
          </MenuButton>
          <MenuSeparator />
        </>
      ) : null}
      {JUMP_CHOICES.map((j) => (
        <MenuButton
          key={j ?? "none"}
          checked={jump === j}
          testId={`markup-jump-${j ?? "none"}`}
          onClick={() => board.setLineJump(j)}
        >
          {T.arrange.jumps[j ?? "none"]}
        </MenuButton>
      ))}
    </Menu>
  );
}

const JOIN_ROUTES: LineRoute[] = ["straight", "elbow", "curve"];
const isAcross = (how: Alignment) => how === "left" || how === "centre" || how === "right";

/** Joining, grouping, turning, lining up and spacing, in the toolbar and the right-click menu. */
function ArrangeItems({ board }: { board: MarkupBoard }) {
  const { arrange, options } = board;
  // One mark on a page that grows has no bottom to line up with.
  const sides = ALIGNMENTS.filter(
    (how) => arrange.canAlign && (board.chosen.length > 1 || !options.keepInside || isAcross(how)),
  );
  return (
    <>
      {arrange.canJoin ? (
        <>
          {JOIN_ROUTES.map((route) => (
            <MenuButton
              key={route}
              testId={`markup-join-${route}`}
              onClick={() => arrange.join(route)}
            >
              {T.arrange.join[route]}
            </MenuButton>
          ))}
          <MenuSeparator />
        </>
      ) : null}
      {arrange.canGroup ? (
        <MenuButton
          testId="markup-group"
          shortcut={{ label: "Ctrl+G", keys: "Control+G" }}
          onClick={arrange.group}
        >
          {T.arrange.group}
        </MenuButton>
      ) : null}
      {arrange.canUngroup ? (
        <MenuButton
          testId="markup-ungroup"
          shortcut={{ label: "Ctrl+Shift+G", keys: "Control+Shift+G" }}
          onClick={arrange.ungroup}
        >
          {T.arrange.ungroup}
        </MenuButton>
      ) : null}
      {arrange.canTurn ? (
        <>
          <MenuButton testId="markup-turn-right" onClick={() => arrange.turn(90)}>
            {T.arrange.turnRight}
          </MenuButton>
          <MenuButton testId="markup-turn-left" onClick={() => arrange.turn(-90)}>
            {T.arrange.turnLeft}
          </MenuButton>
        </>
      ) : null}
      {sides.map((how) => (
        <MenuButton key={how} testId={`markup-align-${how}`} onClick={() => arrange.align(how)}>
          {T.arrange.align[how]}
        </MenuButton>
      ))}
      {arrange.canSpace ? (
        <>
          <MenuButton testId="markup-space-across" onClick={() => arrange.space("across")}>
            {T.arrange.spaceAcross}
          </MenuButton>
          <MenuButton testId="markup-space-down" onClick={() => arrange.space("down")}>
            {T.arrange.spaceDown}
          </MenuButton>
        </>
      ) : null}
    </>
  );
}

function ArrangeMenu({ board }: { board: MarkupBoard }) {
  const { arrange } = board;
  if (!arrange.canTurn && !arrange.canAlign && !arrange.canGroup) return null;
  return (
    <Menu
      label={T.arrange.title}
      trigger={T.arrange.title}
      triggerClassName={buttonClass("secondary", "mini")}
      testId="markup-arrange"
      align="start"
    >
      <ArrangeItems board={board} />
    </Menu>
  );
}

/**
 * The surface: the canvas that takes the pointer and the keys (and shows the selection, handles
 * and connection points), with `under` beneath it and the text boxes for words over it.
 */
export function MarkupSurface({
  board,
  label,
  under,
  className = "",
  live = true,
}: {
  board: MarkupBoard;
  label: string;
  under?: ReactNode;
  className?: string;
  /** Off, the pointer goes through to what lies under the marks (a page's writing). */
  live?: boolean;
}) {
  const { display, out, typing, tool, pixelRatio, attachCanvas } = board;
  // The canvas is the surface's own; the board is told where it is once it is there.
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    attachCanvas(canvasRef.current);
  });
  useEffect(() => () => attachCanvas(null), [attachCanvas]);
  if (!display || !out) return null;
  const typingLine =
    typing?.mode === "line" ? board.markup.shapes.find((s) => s.id === typing.id) : undefined;
  const lineAt = typingLine?.kind === "line" ? lineWords(typingLine, display) : null;
  const typingShape =
    typing?.mode === "shape" ? board.markup.shapes.find((s) => s.id === typing.id) : undefined;
  return (
    <div
      className={`relative ${className}`}
      style={{ width: display.width, height: display.height }}
    >
      {under}
      <canvas
        ref={canvasRef}
        tabIndex={live || board.markup.shapes.length > 0 ? 0 : -1}
        role="application"
        aria-label={label}
        data-testid="markup-canvas"
        onPointerDown={board.onPointerDown}
        onPointerMove={board.onPointerMove}
        onPointerUp={board.onPointerUp}
        onPointerCancel={() => board.setGesture(null)}
        onPointerLeave={board.onPointerLeave}
        onDoubleClick={board.onDoubleClick}
        onContextMenu={board.onContextMenu}
        className={`absolute inset-0 block size-full ${live ? "pointer-events-auto touch-none" : "pointer-events-none"} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
          board.hoverCursor ??
          (tool === "select"
            ? "cursor-default"
            : tool === "text"
              ? "cursor-text"
              : "cursor-crosshair")
        }`}
      />
      {typing?.mode === "label" ? (
        <input
          autoFocus
          aria-label={T.textLabel}
          data-markup-typing=""
          data-testid="markup-text"
          maxLength={MARKUP_TEXT_MAX}
          value={typing.text}
          onChange={(e) => board.setTyping({ ...typing, text: e.target.value })}
          onBlur={board.commitText}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              board.commitText();
            }
          }}
          className="pointer-events-auto absolute h-8 min-w-40 rounded-md border border-accent bg-surface/95 px-2 text-sm shadow-sm outline-none"
          style={{
            left: typing.x * display.width,
            top: typing.y * display.height,
            color: MARKUP_HEX[board.colour === "white" ? "ink" : board.colour],
          }}
        />
      ) : null}
      {typing?.mode === "line" && lineAt ? (
        <input
          autoFocus
          aria-label={T.arrange.lineText}
          data-markup-typing=""
          data-testid="markup-line-words"
          maxLength={MARKUP_TEXT_MAX}
          value={typing.text}
          onChange={(e) => board.setTyping({ ...typing, text: e.target.value })}
          onBlur={board.commitText}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              board.commitText();
            }
          }}
          className="pointer-events-auto absolute h-8 w-44 -translate-x-1/2 -translate-y-1/2 rounded-md border border-accent bg-surface/95 px-2 text-center text-sm shadow-sm outline-none"
          style={{ left: lineAt.x, top: lineAt.y }}
        />
      ) : null}
      {typing?.mode === "shape" && typingShape?.kind === "shape" ? (
        <textarea
          autoFocus
          aria-label={T.shapeText}
          data-markup-typing=""
          data-testid="markup-shape-text"
          maxLength={MARKUP_SHAPE_TEXT_MAX}
          value={typing.text}
          onChange={(e) => board.setTyping({ ...typing, text: e.target.value })}
          onBlur={board.commitText}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => {
            // Enter finishes; Shift+Enter starts a new line.
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              board.commitText();
            }
          }}
          className="pointer-events-auto absolute resize-none overflow-hidden rounded-sm border border-dashed border-accent bg-transparent p-1 text-center leading-tight font-semibold outline-none"
          style={{
            left: typingShape.x * display.width,
            top: typingShape.y * display.height,
            width: Math.max(40, typingShape.w * display.width),
            height: Math.max(28, typingShape.h * display.height),
            paddingTop: Math.max(
              4,
              (typingShape.h * display.height) / 2 -
                (textSize(typingShape, out) / pixelRatio) * 0.7,
            ),
            fontSize: textSize(typingShape, out) / pixelRatio,
            transform: angleOf(typingShape) ? `rotate(${angleOf(typingShape)}deg)` : undefined,
            color:
              typingShape.fill === "solid"
                ? undefined
                : MARKUP_HEX[typingShape.colour === "white" ? "ink" : typingShape.colour],
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * The right-click menu (Shift+F10 or the menu key): for a mark, edit text, cut, copy, paste,
 * duplicate, restack, change shape, fill or arrowheads, colour and delete; for the bare surface,
 * paste, undo and redo. Each item shows its key.
 */
export function MarkupMenu({
  board,
  surfaceLabel,
  container,
  extra,
}: {
  board: MarkupBoard;
  /** The host's own choices for a mark. */
  extra?: (mark: MarkupShape) => ReactNode;
  surfaceLabel: string;
  container?: HTMLElement | null;
}) {
  const { menu, clipboard } = board;
  if (!menu) return null;
  const menuMark = menu.id ? (board.markup.shapes.find((s) => s.id === menu.id) ?? null) : null;
  const several = board.chosen.length > 1;
  const menuLabel = (mark: MarkupShape) =>
    several ? T.picked(board.chosen.length) : T.menu.mark(kindName(mark));
  const canPaste =
    clipboard?.marks.some((s) =>
      board.options.picture ? s.kind !== "image" : s.kind !== "redact",
    ) ?? false;
  const pasteItem = canPaste ? (
    <MenuButton
      testId="markup-menu-paste"
      shortcut={{ label: "Ctrl+V", keys: "Control+V" }}
      onClick={board.paste}
    >
      {T.menu.paste}
    </MenuButton>
  ) : null;
  return (
    <ContextMenu
      at={menu}
      label={menuMark ? menuLabel(menuMark) : surfaceLabel}
      onClose={() => board.setMenu(null)}
      container={container}
    >
      {menuMark ? (
        <>
          {!several &&
          (menuMark.kind === "shape" || menuMark.kind === "text" || menuMark.kind === "line") ? (
            <MenuButton
              testId="markup-menu-edit-text"
              shortcut={{ label: "F2", keys: "F2" }}
              // After the menu has closed and given focus back, or it would take it from the box.
              onClick={() => requestAnimationFrame(() => board.editText(menuMark))}
            >
              {T.menu.editText}
            </MenuButton>
          ) : null}
          <MenuButton
            testId="markup-menu-cut"
            shortcut={{ label: "Ctrl+X", keys: "Control+X" }}
            onClick={board.cutSelected}
          >
            {T.menu.cut}
          </MenuButton>
          <MenuButton
            testId="markup-menu-copy"
            shortcut={{ label: "Ctrl+C", keys: "Control+C" }}
            onClick={board.copySelected}
          >
            {T.menu.copy}
          </MenuButton>
          {pasteItem}
          <MenuButton
            testId="markup-menu-duplicate"
            shortcut={{ label: "Ctrl+D", keys: "Control+D" }}
            onClick={board.duplicateSelected}
          >
            {T.menu.duplicate}
          </MenuButton>
          {several ? null : extra?.(menuMark)}
          <MenuSeparator />
          <ArrangeItems board={board} />
          <MenuSeparator />
          {ORDER_ITEMS.map(([order, label, keys]) => (
            <MenuButton
              key={order}
              testId={`markup-menu-${order}`}
              shortcut={{ label, keys }}
              onClick={() => board.orderSelected(order)}
            >
              {T.menu[order]}
            </MenuButton>
          ))}
          <MenuSeparator />
          {!several && (menuMark.kind === "shape" || menuMark.kind === "line") ? (
            <MenuButton
              testId="markup-menu-change-shape"
              shortcut={{ label: "S", keys: "S" }}
              onClick={() => requestAnimationFrame(() => board.setGalleryOpen(true))}
            >
              {T.menu.changeShape}
            </MenuButton>
          ) : null}
          {menuMark.kind === "shape"
            ? MARKUP_FILLS.map((f) => (
                <MenuButton
                  key={f}
                  checked={menuMark.fill === f}
                  testId={`markup-menu-fill-${f}`}
                  onClick={() => board.restyle({ fill: f })}
                >
                  {T.fills[f]}
                </MenuButton>
              ))
            : null}
          {!several && menuMark.kind === "line" ? (
            <>
              {JUMP_CHOICES.map((j) => (
                <MenuButton
                  key={j ?? "none"}
                  checked={(menuMark.jump ?? null) === j}
                  testId={`markup-menu-jump-${j ?? "none"}`}
                  onClick={() => board.setLineJump(j)}
                >
                  {T.arrange.jumps[j ?? "none"]}
                </MenuButton>
              ))}
              <MenuSeparator />
              {LINE_HEADS.map((h) => (
                <MenuButton
                  key={h}
                  checked={menuMark.heads === h}
                  testId={`markup-menu-heads-${h}`}
                  onClick={() => board.changeSelected((s) => ({ ...s, heads: h }) as MarkupShape)}
                >
                  {T.menu.heads[h]}
                </MenuButton>
              ))}
              <MenuButton
                testId="markup-menu-reverse"
                onClick={() => board.changeSelected(reverseLine)}
              >
                {T.menu.reverse}
              </MenuButton>
            </>
          ) : null}
          <div
            role="group"
            aria-label={T.menu.colours}
            className="flex items-center gap-1.5 px-4 py-2"
          >
            {MARKUP_COLOURS.map((c, i) => (
              <button
                key={c}
                type="button"
                role="menuitemradio"
                tabIndex={-1}
                aria-checked={menuMark.colour === c}
                aria-label={T.colours[c]}
                aria-keyshortcuts={String(i + 1)}
                data-testid={`markup-menu-colour-${c}`}
                onClick={() => board.restyle({ colour: c })}
                className={`size-6 rounded-full border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                  menuMark.colour === c
                    ? "ring-2 ring-accent ring-offset-2 ring-offset-surface"
                    : ""
                } ${c === "white" ? "border-line-strong" : "border-transparent"}`}
                style={{ backgroundColor: MARKUP_HEX[c] }}
              />
            ))}
          </div>
          <MenuSeparator />
          <MenuButton
            tone="danger"
            testId="markup-menu-delete"
            shortcut={{ label: "Del", keys: "Delete" }}
            onClick={board.removeSelected}
          >
            {T.menu.delete}
          </MenuButton>
        </>
      ) : (
        <>
          {pasteItem}
          <MenuButton
            testId="markup-menu-undo"
            shortcut={{ label: "Ctrl+Z", keys: "Control+Z" }}
            onClick={board.undo}
          >
            {T.undo}
          </MenuButton>
          <MenuButton
            testId="markup-menu-redo"
            shortcut={{ label: "Ctrl+Y", keys: "Control+Y" }}
            onClick={board.redo}
          >
            {T.redo}
          </MenuButton>
        </>
      )}
    </ContextMenu>
  );
}
