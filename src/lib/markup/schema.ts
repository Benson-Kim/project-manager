import { z } from "zod";
import { LINE_HEADS, LINE_ROUTES } from "./shape-catalogue";

/**
 * The marks of a picture's markup (ADR-0087) and of a drawing in text (ADR-0088): lines, the
 * gallery's shapes, pen and highlighter strokes, labels, numbered steps and redactions.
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
};
const markupBox = { x: unit, y: unit, w: unit, h: unit };

/** What fills a shape: nothing, a see-through tint of its colour, or its colour. */
export const MARKUP_FILLS = ["none", "tint", "solid"] as const;
export const MARKUP_SHAPE_TEXT_MAX = 500;

/** A shape's connection points: the middle of its top, right, bottom and left side. */
export const MARKUP_SITES = ["n", "e", "s", "w"] as const;
export type MarkupSite = (typeof MARKUP_SITES)[number];

/** A line's end held to a shape's connection point, so it follows the shape when it moves. */
const lineEnd = z
  .object({ id: blockId, site: z.enum(MARKUP_SITES) })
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

export const markupShapeSchema = z.preprocess(
  upgradeMark,
  z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("line"),
      ...markupBase,
      x1: unit,
      y1: unit,
      x2: unit,
      y2: unit,
      route: z.enum(LINE_ROUTES).catch("straight"),
      heads: z.enum(LINE_HEADS).catch("none"),
      from: lineEnd,
      to: lineEnd,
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
    }),
    z.object({
      kind: z.literal("pen"),
      ...markupBase,
      /** Highlighter: a wide, see-through stroke. */
      highlight: z.boolean().catch(false),
      points: z.array(unit).max(MARKUP_PEN_POINTS_MAX * 2),
    }),
    z.object({
      kind: z.literal("text"),
      ...markupBase,
      x: unit,
      y: unit,
      text: z.string().trim().min(1).max(MARKUP_TEXT_MAX),
    }),
    z.object({
      kind: z.literal("step"),
      ...markupBase,
      x: unit,
      y: unit,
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
export type MarkupShape = z.infer<typeof markupShapeSchema>;

export const imageMarkupSchema = z.object({
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).catch(0),
  flipX: z.boolean().catch(false),
  shapes: z.array(markupShapeSchema).max(MARKUP_SHAPES_MAX).catch([]),
});
export type ImageMarkup = z.infer<typeof imageMarkupSchema>;
