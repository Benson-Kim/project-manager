import { z } from "zod";
import { isAllowedImageSrc } from "@/lib/rich-text/images";
import { LINE_JUMPS } from "./line-cuts";
import { LINE_HEADS, LINE_ROUTES } from "./shape-catalogue";

/**
 * The marks of a picture's markup (ADR-0087) and of a drawing in text (ADR-0088): lines, the
 * gallery's shapes, pen and highlighter strokes, labels, numbered steps, redactions and, in a
 * drawing, pictures (ADR-0095).
 */

const blockId = z.string().trim().min(1).max(64);

/** The markup colours: what each means on a project picture (a problem, a caution, done, a note). */
export const MARKUP_COLOURS = ["red", "amber", "green", "blue", "ink", "white"] as const;
export const MARKUP_WIDTHS = [1, 2, 3] as const;
export const MARKUP_SHAPES_MAX = 200;
export const MARKUP_PEN_POINTS_MAX = 1_000;
export const MARKUP_TEXT_MAX = 200;
export type MarkupColour = (typeof MARKUP_COLOURS)[number];
export type MarkupFill = (typeof MARKUP_FILLS)[number];

/** Positions are fractions (0..1) of the picture as turned (rotation, flip), so any size draws it. */
const unit = z.number().finite().min(-0.5).max(1.5);
const markupBase = {
  id: blockId,
  colour: z.enum(MARKUP_COLOURS).catch("red"),
  width: z.number().int().min(1).max(3).catch(2),
  /** Marks sharing a group are picked, moved, turned and lined up as one. */
  group: blockId.optional().catch(undefined),
};
/** How far a mark is turned about its own middle, in degrees clockwise; none when upright. */
const angle = z.number().finite().min(-360).max(360).optional().catch(undefined);

/** What fills a shape: nothing, a see-through tint of its colour, or its colour. */
export const MARKUP_FILLS = ["none", "tint", "solid"] as const;
export const MARKUP_SHAPE_TEXT_MAX = 500;

/** A shape's connection points: the middle of its top, right, bottom and left side. */
export const MARKUP_SITES = ["n", "e", "s", "w"] as const;
export type MarkupSite = (typeof MARKUP_SITES)[number];

/** A line's end held to a shape's connection point, so it follows the shape when it moves. */
const lineEnd = z
  .object({
    id: blockId,
    site: z.enum(MARKUP_SITES),
    /** The way that point faces once its shape is turned; the point's own side when left out. */
    faces: z.enum(MARKUP_SITES).optional().catch(undefined),
  })
  .optional()
  .catch(undefined);

/**
 * Marks drawn before the gallery (an arrow, a box, a ring) read as the line and shapes that
 * replaced them, so a picture marked up then keeps its marks.
 */
function upgradeMark(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const mark = value as Record<string, unknown>;
  if (mark.kind === "arrow") return { ...mark, kind: "line", heads: mark.heads ?? "end" };
  if (mark.kind === "rect") return { ...mark, kind: "shape", shape: "rect" };
  if (mark.kind === "ellipse") return { ...mark, kind: "shape", shape: "oval" };
  return mark;
}

/** The marks' shape, their positions within `across` and `down`. */
const marksWithin = (across: z.ZodNumber, down: z.ZodNumber) => {
  const markupBox = { x: across, y: down, w: across, h: down };
  return z.preprocess(
    upgradeMark,
    z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("line"),
        ...markupBase,
        x1: across,
        y1: down,
        x2: across,
        y2: down,
        route: z.enum(LINE_ROUTES).catch("straight"),
        heads: z.enum(LINE_HEADS).catch("none"),
        from: lineEnd,
        to: lineEnd,
        /** Words on the line, halfway along it. */
        text: z.string().max(MARKUP_TEXT_MAX).optional().catch(undefined),
        /** How it gets over the lines it crosses; it runs straight through them when left out. */
        jump: z.enum(LINE_JUMPS).optional().catch(undefined),
      }),
      z.object({
        kind: z.literal("shape"),
        ...markupBase,
        ...markupBox,
        /** A shape of the gallery (shape-catalogue.ts); one no longer there draws as a box. */
        shape: z
          .string()
          .regex(/^[a-z0-9-]{1,40}$/)
          .catch("rect"),
        fill: z.enum(MARKUP_FILLS).catch("none"),
        /** Words inside the shape (a callout, a flowchart step). */
        text: z.string().max(MARKUP_SHAPE_TEXT_MAX).catch(""),
        angle,
      }),
      z.object({
        kind: z.literal("image"),
        ...markupBase,
        ...markupBox,
        /** A stored picture of the app's own; never an address from elsewhere. */
        src: z.string().refine((value) => isAllowedImageSrc(value)),
        /** What the picture is called, for a screen reader. */
        alt: z.string().max(255).optional().catch(undefined),
        angle,
      }),
      z.object({
        kind: z.literal("pen"),
        ...markupBase,
        /** Highlighter: a wide, see-through stroke. */
        highlight: z.boolean().catch(false),
        points: z.array(down).max(MARKUP_PEN_POINTS_MAX * 2),
      }),
      z.object({
        kind: z.literal("text"),
        ...markupBase,
        x: across,
        y: down,
        text: z.string().trim().min(1).max(MARKUP_TEXT_MAX),
        angle,
      }),
      z.object({
        kind: z.literal("step"),
        ...markupBase,
        x: across,
        y: down,
        n: z.number().int().min(1).max(999),
      }),
      z.object({
        kind: z.literal("redact"),
        ...markupBase,
        ...markupBox,
        style: z.enum(["solid", "pixelate"]).catch("solid"),
      }),
    ]),
  );
};

export const markupShapeSchema = marksWithin(unit, unit);
export type MarkupShape = z.infer<typeof markupShapeSchema>;

/**
 * A mark on a notes page itself (ADR-0095): positions are parts of PAGE_CANVAS_UNIT pixels from
 * the top left of the writing, down as far as a long page goes.
 */
export const PAGE_CANVAS_UNIT = 820;
export const pageMarkSchema = marksWithin(unit, z.number().finite().min(-0.5).max(50)).refine(
  (mark) =>
    mark.kind !== "redact" && (mark.kind !== "image" || isAllowedImageSrc(mark.src, "note")),
);

export const imageMarkupSchema = z.object({
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).catch(0),
  flipX: z.boolean().catch(false),
  shapes: z.array(markupShapeSchema).max(MARKUP_SHAPES_MAX).catch([]),
});
export type ImageMarkup = z.infer<typeof imageMarkupSchema>;
