import { z } from "zod";
import { isAllowedImageSrc } from "@/lib/rich-text/images";
import { richTextSchema } from "@/lib/rich-text/schema";
import { readStickyColor } from "@/lib/sticky/palette";
import {
  imageMarkupSchema,
  MARKUP_SHAPES_MAX,
  pageMarkSchema,
  type MarkupShape,
} from "@/lib/markup/schema";

// The marks themselves are shared with drawings in text (ADR-0088): one schema for both.
export {
  imageMarkupSchema,
  markupShapeSchema,
  MARKUP_COLOURS,
  MARKUP_FILLS,
  MARKUP_PEN_POINTS_MAX,
  MARKUP_SHAPE_TEXT_MAX,
  MARKUP_SHAPES_MAX,
  MARKUP_SITES,
  MARKUP_TEXT_MAX,
  MARKUP_WIDTHS,
  type ImageMarkup,
  type MarkupColour,
  type MarkupFill,
  type MarkupShape,
  type MarkupSite,
} from "@/lib/markup/schema";

/**
 * The page layout document (ADR-0084). A page is an ordered list of blocks: a flow block
 * (rich text with an optional picture set into it) or a bento block (two pictures paired
 * side by side), under one canvas of shapes and pictures placed freely on the page (ADR-0095).
 * Pictures in the text carry their own placement and optics; sticky notes float over the
 * sheet. The whole document is stored as JSON on app.NoteTab.LayoutJson, alongside the page's
 * plain HTML in Content, which search and print keep using.
 *
 * Sticky-note positions are pixels on the page sheet, which is a fixed width, never viewport
 * coordinates (ADR-0074): the same note sits in the same place on every screen.
 */

export const PAGE_FONT_FAMILIES = ["font-sans", "font-serif", "font-mono", "font-display"] as const;
export const PAGE_FONT_SIZES = ["14px", "15px", "16px", "17px", "20px"] as const;
export const PAGE_FONT_SIZE_CHOICES = ["14px", "15px", "17px", "20px"] as const;

export const IMAGE_ALIGNS = ["float-left", "center", "float-right", "breakout"] as const;
export const IMAGE_SHADOWS = ["none", "soft", "elevated", "ambient"] as const;
export const IMAGE_SHAPES = [
  "sharp",
  "rounded",
  "squircle",
  "arch",
  "capsule",
  "soft-fade",
] as const;
export const IMAGE_FRAMES = ["clean", "glass-rim", "browser", "editorial"] as const;
export const IMAGE_PRESETS = ["original", "crisp", "mono", "duotone", "cyber"] as const;
export const PAGE_NUMBER_STYLES = ["page-x-of-y", "x-slash-y", "roman", "hidden"] as const;
export const PAGE_STATUSES = ["draft", "in-review", "needs-revision", "approved"] as const;

export type PageFontFamily = (typeof PAGE_FONT_FAMILIES)[number];
export type PageFontSize = (typeof PAGE_FONT_SIZES)[number];
export type ImageAlign = (typeof IMAGE_ALIGNS)[number];
export type ImageShadow = (typeof IMAGE_SHADOWS)[number];
export type ImageShape = (typeof IMAGE_SHAPES)[number];
export type ImageFrame = (typeof IMAGE_FRAMES)[number];
export type ImagePreset = (typeof IMAGE_PRESETS)[number];
export type PageNumberStyle = (typeof PAGE_NUMBER_STYLES)[number];
export type PageStatus = (typeof PAGE_STATUSES)[number];

/** A page holds at most this much layout, so one save can never be unbounded. */
export const PAGE_LAYOUT_MAX = 400_000;
/** The HTML one flow block may hold once sanitised. */
export const PAGE_BLOCK_HTML_MAX = 200_000;
/** Pictures are uploaded and referenced by address; their bytes never sit in the layout. */
export const PAGE_IMAGE_SRC_MAX = 4_096;
export const PAGE_BLOCKS_MAX = 200;
export const PAGE_STICKY_MAX = 40;
export const STICKY_TEXT_MAX = 600;
export const IMAGE_CAPTION_MAX = 300;
/** The page sheet's width in CSS pixels; sticky notes are placed inside it. */
export const PAGE_SHEET_WIDTH = 820;

const blockId = z.string().trim().min(1).max(64);
const pct = z.number().finite();

export const imageFiltersSchema = z.object({
  exposure: pct.min(50).max(150).catch(100),
  clarity: pct.min(50).max(150).catch(100),
  warmth: pct.min(0).max(100).catch(0),
  saturation: pct.min(0).max(200).catch(100),
  preset: z.enum(IMAGE_PRESETS).catch("original"),
});

export const pageImageSchema = z.object({
  id: blockId,
  title: z
    .string()
    .max(255)
    .nullish()
    .transform((v) => v ?? ""),
  src: z
    .string()
    .max(PAGE_IMAGE_SRC_MAX)
    .refine((v) => isAllowedImageSrc(v, "note"), "Invalid image source"),
  /**
   * The picture before markup (ADR-0087). `src` is then the marked-up copy, drawn from this and
   * `markup`, so the marks can be changed or taken off again. A redacted picture keeps neither.
   */
  originalSrc: z
    .string()
    .max(PAGE_IMAGE_SRC_MAX)
    .nullish()
    .refine((v) => v == null || isAllowedImageSrc(v, "note"), "Invalid image source")
    .transform((v) => v ?? null),
  markup: imageMarkupSchema.nullish().transform((v) => v ?? null),
  accent: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .catch("#6366F1"),
  caption: z
    .string()
    .max(IMAGE_CAPTION_MAX)
    .nullish()
    .transform((v) => v ?? ""),
  align: z.enum(IMAGE_ALIGNS).catch("center"),
  widthPct: pct.min(10).max(140).catch(100),
  wrapMargin: pct.min(0).max(80).catch(24),
  shadow: z.enum(IMAGE_SHADOWS).catch("soft"),
  shape: z.enum(IMAGE_SHAPES).catch("rounded"),
  frame: z.enum(IMAGE_FRAMES).catch("clean"),
  zoom: pct.min(1).max(4).catch(1),
  panX: pct.min(0).max(100).catch(50),
  panY: pct.min(0).max(100).catch(50),
  filters: imageFiltersSchema,
});

export type PageImage = z.infer<typeof pageImageSchema>;

const blockHtml = richTextSchema({ max: PAGE_BLOCK_HTML_MAX }).transform((v) => v ?? "");

export const flowBlockSchema = z.object({
  type: z.literal("flow"),
  id: blockId,
  image: pageImageSchema.nullish().transform((v) => v ?? null),
  html: blockHtml,
});

export const bentoBlockSchema = z.object({
  type: z.literal("bento"),
  id: blockId,
  images: z.array(pageImageSchema).min(1).max(2),
  ratios: z.array(pct.min(15).max(85)).length(2).catch([50, 50]),
  gap: pct.min(0).max(60).catch(14),
  height: pct.min(80).max(900).catch(250),
});

export const pageBlockSchema = z.discriminatedUnion("type", [flowBlockSchema, bentoBlockSchema]);

export type FlowBlock = z.infer<typeof flowBlockSchema>;
export type BentoBlock = z.infer<typeof bentoBlockSchema>;
export type PageBlock = z.infer<typeof pageBlockSchema>;

export const stickyNoteSchema = z.object({
  id: blockId,
  colour: z.unknown().transform(readStickyColor),
  x: pct.min(0).max(PAGE_SHEET_WIDTH).catch(8),
  y: pct.min(0).max(20_000).catch(8),
  text: z.string().max(STICKY_TEXT_MAX),
  hidden: z.boolean().optional().catch(undefined),
});

export type StickyNote = z.infer<typeof stickyNoteSchema>;

export const pageLayoutSchema = z.object({
  fontFamily: z.enum(PAGE_FONT_FAMILIES).catch("font-sans"),
  fontSize: z.enum(PAGE_FONT_SIZES).catch("15px"),
  blocks: z.array(pageBlockSchema).max(PAGE_BLOCKS_MAX),
  stickyNotes: z.array(stickyNoteSchema).max(PAGE_STICKY_MAX),
  /** Shapes, lines and pictures on the page itself; left out when there are none. */
  marks: z.array(pageMarkSchema).max(MARKUP_SHAPES_MAX).optional(),
});

export type PageLayout = z.infer<typeof pageLayoutSchema>;

/** The stored marks that read, any others left out, so one bad mark never costs the page. */
export function readPageMarks(raw: unknown): MarkupShape[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const marks = raw.slice(0, MARKUP_SHAPES_MAX).flatMap((item) => {
    const parsed = pageMarkSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
  return marks.length > 0 ? marks : undefined;
}

/**
 * A page of plain words: one flow block, whose id is fixed so that reading the same page twice —
 * on the server and again in the browser — names its block the same. Ids need only be unique
 * within a page.
 */
export function emptyPageLayout(html = "<p></p>"): PageLayout {
  return {
    fontFamily: "font-sans",
    fontSize: "15px",
    blocks: [{ type: "flow", id: "blk-1", image: null, html }],
    stickyNotes: [],
  };
}

/** Reads a stored LayoutJson. Anything unreadable falls back to one flow block holding the HTML. */
export function parsePageLayout(json: string | null | undefined, html: string | null): PageLayout {
  if (json) {
    try {
      const parsed = pageLayoutSchema.safeParse(JSON.parse(json));
      if (parsed.success) return parsed.data;
    } catch {
      // falls through to the HTML-only page below
    }
  }
  return emptyPageLayout(html && html.trim() ? html : "<p></p>");
}

/** The page's HTML for search, print and the list previews: every flow block, in order. */
export function layoutToHtml(layout: PageLayout): string {
  return layout.blocks
    .filter((b): b is FlowBlock => b.type === "flow")
    .map((b) => b.html)
    .join("");
}

let blockCounter = 0;

export function newBlockId(prefix: string): string {
  blockCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${blockCounter.toString(36)}`;
}
