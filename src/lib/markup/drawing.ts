import {
  angleOf,
  boxFrom,
  CHAR_WIDTH,
  fillColour,
  lineDrawing,
  lineWords,
  MARKUP_HEX,
  middleOf,
  ON_HEX,
  scaleMarks,
  shapeDef,
  stepRadius,
  strokeWidth,
  textSize,
  wrapLines,
  type Size,
} from "./markup";
import { MARKUP_SHAPES_MAX, markupShapeSchema, type MarkupShape } from "./schema";
import type { GalleryItem } from "./shape-catalogue";

/**
 * A drawing in text (ADR-0088): the gallery's shapes, lines, pen strokes, labels and steps on a
 * blank surface that sits in a page's text like a picture. It is stored in the text's HTML as
 *
 *   <div data-drawing="[…marks…]" data-width="640" data-height="300"><svg>…</svg></div>
 *
 * The marks (JSON, positions as fractions of the surface) are what the editor reads back. The SVG
 * is what every reader sees — the page, print, search — and is never trusted from the stored HTML:
 * the sanitiser drops it and draws it again from the checked marks with `drawingSvg`, the same
 * function the editor shows, so what is on screen is what is kept.
 */

/** The tag and the attributes a drawing is written with. */
export const DRAWING_ATTRIBUTE = "data-drawing";
export const DRAWING_WIDTH_ATTRIBUTE = "data-width";
export const DRAWING_HEIGHT_ATTRIBUTE = "data-height";

/** A new drawing's size, and the sizes one may be given, in CSS pixels. */
export const DRAWING_DEFAULT: Size = { width: 640, height: 300 };
export const DRAWING_MIN: Size = { width: 120, height: 60 };
export const DRAWING_MAX: Size = { width: 1600, height: 1600 };

/** A drawing's marks from its stored JSON: the marks that read, any others left out. */
export function parseDrawing(json: string | null | undefined): MarkupShape[] | null {
  if (!json) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(raw)) return null;
  const shapes: MarkupShape[] = [];
  for (const item of raw.slice(0, MARKUP_SHAPES_MAX)) {
    const parsed = markupShapeSchema.safeParse(item);
    // Hiding part of a picture means nothing on a blank surface.
    if (parsed.success && parsed.data.kind !== "redact") shapes.push(parsed.data);
  }
  return shapes;
}

/** A stored size: whole pixels within the bounds, or null. */
export function drawingSide(value: string | number | null | undefined, axis: "width" | "height") {
  const n = typeof value === "number" ? value : Number(String(value ?? "").trim());
  if (!Number.isFinite(n) || String(value ?? "").trim() === "") return null;
  return Math.round(Math.min(DRAWING_MAX[axis], Math.max(DRAWING_MIN[axis], n)));
}

/** Positions a mark may hold, as fractions of its surface (the schema's bounds). */
const REACH = { low: -0.5, high: 1.5 };

/**
 * The marks of a drawing given a new size, each kept where it was on screen (the surface grows or
 * shrinks to the right and down); null when that would take one past where a mark may sit.
 */
export function resizeDrawing(
  shapes: readonly MarkupShape[],
  from: Size,
  to: Size,
): MarkupShape[] | null {
  const scaled = scaleMarks(shapes, from.width / to.width, from.height / to.height);
  const inside = (v: number) => v >= REACH.low && v <= REACH.high;
  for (const s of scaled) {
    const values =
      s.kind === "line"
        ? [s.x1, s.y1, s.x2, s.y2]
        : s.kind === "pen"
          ? s.points
          : s.kind === "shape" || s.kind === "redact" || s.kind === "image"
            ? [s.x, s.y, s.w, s.h]
            : [s.x, s.y];
    if (!values.every(inside)) return null;
  }
  return scaled;
}

/** A new mark's look. */
type Look = { id: string; colour: MarkupShape["colour"]; width: number };

/**
 * A gallery shape or line put into a drawing of `size` at its usual size (160 × 100 pixels for a
 * shape, 160 across on a slant for a line), in the middle, each further one a step down and
 * right.
 */
export function placeInDrawing(
  item: GalleryItem,
  size: Size,
  count: number,
  look: Look,
): MarkupShape | null {
  const step = (count % 6) * 16;
  const cx = size.width / 2 + step;
  const cy = size.height / 2 + step;
  if (item.type === "shape") {
    const w = Math.min(160, size.width * 0.8);
    const h = Math.min(100, size.height * 0.8);
    const box = boxFrom(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2);
    return {
      kind: "shape",
      ...look,
      shape: item.shape,
      fill: "tint",
      text: "",
      x: box.x / size.width,
      y: box.y / size.height,
      w: box.w / size.width,
      h: box.h / size.height,
    };
  }
  if (item.type === "line") {
    const half = Math.min(80, size.width * 0.4);
    // On a slant, so an elbow or a curve shows its bend.
    const rise = Math.min(30, size.height * 0.3);
    return {
      kind: "line",
      ...look,
      route: item.route,
      heads: item.heads,
      x1: (cx - half) / size.width,
      y1: (cy + rise) / size.height,
      x2: (cx + half) / size.width,
      y2: (cy - rise) / size.height,
    };
  }
  return null;
}

const FONT = "ui-sans-serif, system-ui, sans-serif";

const n = (value: number) => String(Math.round(value * 100) / 100);

/**
 * One element of a drawing's picture: an SVG tag, its attributes and what it holds (elements, or
 * words as text). The page writes it out with `svgMarkup`, the editor renders it as elements,
 * and the text's copy builds it in the document: never markup parsed from a string.
 */
export interface SvgElement {
  tag: "svg" | "g" | "path" | "polyline" | "circle" | "text" | "tspan" | "image";
  attrs: Record<string, string>;
  children: (SvgElement | string)[];
}

function el(
  tag: SvgElement["tag"],
  values: Record<string, string | number | undefined>,
  children: (SvgElement | string)[] = [],
): SvgElement {
  const attrs: Record<string, string> = {};
  for (const [key, value] of Object.entries(values))
    if (value !== undefined) attrs[key] = typeof value === "number" ? n(value) : value;
  return { tag, attrs, children };
}

function head(x: number, y: number, angle: number, size: number, colour: string): SvgElement {
  const a = [x - size * Math.cos(angle - Math.PI / 7), y - size * Math.sin(angle - Math.PI / 7)];
  const b = [x - size * Math.cos(angle + Math.PI / 7), y - size * Math.sin(angle + Math.PI / 7)];
  return el("path", {
    d: `M${n(x)} ${n(y)}L${n(a[0]!)} ${n(a[1]!)}L${n(b[0]!)} ${n(b[1]!)}Z`,
    fill: colour,
  });
}

/** Words on lines of their own, centred at (x, y). */
function rowsSvg(
  rows: readonly string[],
  x: number,
  y: number,
  size: number,
  look: Record<string, string | number | undefined>,
): SvgElement {
  const top = y - ((rows.length - 1) * size * 1.25) / 2;
  return el(
    "text",
    {
      "text-anchor": "middle",
      "dominant-baseline": "central",
      "font-size": size,
      "font-weight": 600,
      ...look,
    },
    rows.map((row, i) => el("tspan", { x, y: top + i * size * 1.25 }, [row])),
  );
}

function lineSvg(
  shape: Extract<MarkupShape, { kind: "line" }>,
  out: Size,
  all: readonly MarkupShape[],
): SvgElement[] {
  const colour = MARKUP_HEX[shape.colour];
  const drawn = lineDrawing(shape, out, all);
  const words = lineWords(shape, out);
  return [
    el("path", {
      d: drawn.d,
      fill: "none",
      stroke: colour,
      "stroke-width": strokeWidth(shape, out),
    }),
    ...drawn.heads.map((at) => head(at.x, at.y, at.angle, drawn.head, colour)),
    ...(words.rows.length > 0
      ? [
          rowsSvg(words.rows, words.x, words.y, words.size, {
            fill: colour,
            stroke: ON_HEX[shape.colour],
            "stroke-width": words.size / 4,
            "paint-order": "stroke",
          }),
        ]
      : []),
  ];
}

/** How many numbers each path command takes. */
const PATH_ARITY: Record<string, number> = {
  M: 2,
  L: 2,
  H: 1,
  V: 1,
  C: 6,
  S: 4,
  Q: 4,
  T: 2,
  A: 7,
  Z: 0,
};

/**
 * A path in a 100 × 100 box stretched to a box of `w` × `h` at (x, y), point by point, as the
 * picture's canvas does it: the outline is stretched, never the line it is drawn with. Arcs keep
 * their axes level (the gallery draws no other), so they stretch exactly.
 */
export function stretchPath(d: string, x: number, y: number, w: number, h: number): string {
  const sx = w / 100;
  const sy = h / 100;
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? [];
  let out = "";
  let i = 0;
  let command = "";
  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i]!)) command = tokens[i++]!;
    const upper = command.toUpperCase();
    const arity = PATH_ARITY[upper];
    if (arity === undefined) return "";
    const relative = command !== upper;
    if (arity === 0) {
      out += "Z";
      continue;
    }
    const args = tokens.slice(i, i + arity).map(Number);
    if (args.length < arity || args.some((v) => !Number.isFinite(v))) return out;
    i += arity;
    const X = (v: number) => n(relative ? v * sx : x + v * sx);
    const Y = (v: number) => n(relative ? v * sy : y + v * sy);
    let mapped: string[];
    if (upper === "H") mapped = [X(args[0]!)];
    else if (upper === "V") mapped = [Y(args[0]!)];
    else if (upper === "A")
      mapped = [
        n(args[0]! * sx),
        n(args[1]! * sy),
        "0",
        String(args[3]),
        String(args[4]),
        X(args[5]!),
        Y(args[6]!),
      ];
    else mapped = args.map((v, k) => (k % 2 === 0 ? X(v) : Y(v)));
    out += command + mapped.join(" ");
  }
  return out;
}

function shapeSvg(shape: Extract<MarkupShape, { kind: "shape" }>, out: Size): SvgElement[] {
  const def = shapeDef(shape.shape);
  const colour = MARKUP_HEX[shape.colour];
  const x = shape.x * out.width;
  const y = shape.y * out.height;
  const w = shape.w * out.width;
  const h = shape.h * out.height;
  const fill = def.open ? null : fillColour(shape.colour, shape.fill);
  const common = { stroke: colour, "stroke-width": strokeWidth(shape, out) };
  const parts = [
    el("path", {
      d: stretchPath(def.d, x, y, w, h),
      ...common,
      fill: fill ? colour : "none",
      "fill-opacity": fill && shape.fill === "tint" ? 0.18 : undefined,
      "fill-rule": def.evenOdd ? "evenodd" : undefined,
    }),
  ];
  if (def.detail)
    parts.push(el("path", { d: stretchPath(def.detail, x, y, w, h), ...common, fill: "none" }));
  const words = shape.text.trim();
  if (!words) return parts;
  const size = textSize(shape, out);
  const lines = wrapLines(words, Math.max(size, w * 0.76), (s) => s.length * size * CHAR_WIDTH);
  const text = rowsSvg(lines, w / 2, h / 2, size, {
    fill: shape.fill === "solid" ? ON_HEX[shape.colour] : colour,
  });
  // Its own viewport keeps the words inside the shape's box.
  parts.push(
    el("svg", { x, y, width: Math.max(1, w), height: Math.max(1, h), overflow: "hidden" }, [text]),
  );
  return parts;
}

/** One mark's elements, turned about its middle when it is turned. */
function markSvg(shape: MarkupShape, out: Size, all: readonly MarkupShape[]): SvgElement[] {
  const parts = uprightSvg(shape, out, all);
  const turn = angleOf(shape);
  if (!turn) return parts;
  const [cx, cy] = middleOf(shape, out);
  return [el("g", { transform: `rotate(${n(turn)} ${n(cx)} ${n(cy)})` }, parts)];
}

function uprightSvg(shape: MarkupShape, out: Size, all: readonly MarkupShape[]): SvgElement[] {
  const colour = MARKUP_HEX[shape.colour];
  const W = out.width;
  const H = out.height;
  switch (shape.kind) {
    case "line":
      return lineSvg(shape, out, all);
    case "shape":
      return shapeSvg(shape, out);
    case "pen": {
      const points: string[] = [];
      for (let i = 0; i + 1 < shape.points.length; i += 2)
        points.push(`${n(shape.points[i]! * W)},${n(shape.points[i + 1]! * H)}`);
      // A dot: a line too short to see, drawn with round ends.
      if (points.length === 1)
        points.push(`${n(shape.points[0]! * W + 0.1)},${n(shape.points[1]! * H)}`);
      const line = strokeWidth(shape, out);
      return [
        el("polyline", {
          points: points.join(" "),
          fill: "none",
          stroke: colour,
          "stroke-width": shape.highlight ? line * 5 : line,
          "stroke-linecap": shape.highlight ? "butt" : undefined,
          "stroke-opacity": shape.highlight ? 0.35 : undefined,
        }),
      ];
    }
    case "text": {
      const size = textSize(shape, out);
      // A halo in the contrasting colour keeps the words readable on anything under them.
      return [
        el(
          "text",
          {
            x: shape.x * W,
            y: shape.y * H,
            "dominant-baseline": "hanging",
            "font-size": size,
            "font-weight": 600,
            fill: colour,
            stroke: ON_HEX[shape.colour],
            "stroke-width": size / 4,
            "paint-order": "stroke",
          },
          [shape.text],
        ),
      ];
    }
    case "step": {
      const r = stepRadius(shape, out);
      const cx = shape.x * W;
      const cy = shape.y * H;
      return [
        el("circle", {
          cx,
          cy,
          r,
          fill: colour,
          stroke: ON_HEX[shape.colour],
          "stroke-width": Math.max(1, r / 6),
        }),
        el(
          "text",
          {
            x: cx,
            y: cy + r * 0.06,
            "text-anchor": "middle",
            "dominant-baseline": "central",
            "font-size": r * (shape.n > 9 ? 0.95 : 1.15),
            "font-weight": 700,
            fill: ON_HEX[shape.colour],
          },
          [String(shape.n)],
        ),
      ];
    }
    case "image":
      // Only ever one of the app's own stored pictures: the schema takes no other address.
      return [
        el("image", {
          href: shape.src,
          x: shape.x * W,
          y: shape.y * H,
          width: shape.w * W,
          height: shape.h * H,
          preserveAspectRatio: "none",
        }),
      ];
    case "redact":
      return [];
  }
}

export const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

/**
 * The drawing's picture, `size` its surface in CSS pixels: built only from the checked marks and
 * the gallery's own outlines, so it carries nothing anyone typed but the words, as text. It
 * scales with the column it sits in, keeping its proportions.
 */
export function drawingSvg(
  shapes: readonly MarkupShape[],
  size: Size,
  label: string,
  overflow: "hidden" | "visible" = "hidden",
): SvgElement {
  return el(
    "svg",
    {
      xmlns: SVG_NAMESPACE,
      viewBox: `0 0 ${size.width} ${size.height}`,
      width: size.width,
      height: size.height,
      role: "img",
      "aria-label": label,
      overflow,
      "font-family": FONT,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    },
    shapes.flatMap((shape) => markSvg(shape, size, shapes)),
  );
}

function escapeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** A picture written out as markup, its words and attribute values escaped. */
export function svgMarkup(node: SvgElement | string): string {
  if (typeof node === "string") return escapeText(node);
  const attrs = Object.entries(node.attrs)
    .map(([key, value]) => ` ${key}="${escapeText(value).replace(/"/g, "&quot;")}"`)
    .join("");
  return `<${node.tag}${attrs}>${node.children.map(svgMarkup).join("")}</${node.tag}>`;
}

/** The words of a drawing, for its accessible name: what its shapes and labels say. */
export function drawingWords(shapes: readonly MarkupShape[]): string {
  return shapes
    .map((s) => {
      if (s.kind === "image") return s.alt?.trim() ?? "";
      return s.kind === "shape" || s.kind === "text" || s.kind === "line"
        ? (s.text?.trim() ?? "")
        : "";
    })
    .filter(Boolean)
    .join(", ");
}
