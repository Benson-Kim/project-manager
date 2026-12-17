import type { CSSProperties } from "react";
import { isEmptyRichText } from "@/lib/rich-text/schema";
import {
  newBlockId,
  type BentoBlock,
  type FlowBlock,
  type ImageAlign,
  type ImagePreset,
  type PageBlock,
  type PageImage,
  type PageLayout,
  type StickyNote,
} from "../schemas/page-layout";

/**
 * The page's layout rules, kept out of the components so they can be tested on their own
 * (ADR-0084): where a picture may sit, what a resize snaps to, how a pair is split, what the
 * footer numbers read, and what the page header counts.
 */

/** The widths a resize settles on, as a share of the writing column. */
export const SNAP_HARMONICS = [33, 50, 66, 100, 120] as const;
/** How near a width must come, in percentage points, before it snaps. */
export const SNAP_TOLERANCE = 3;

export const OPTICAL_PRESETS: Record<
  ImagePreset,
  { exposure: number; clarity: number; warmth: number; saturation: number }
> = {
  original: { exposure: 100, clarity: 100, warmth: 0, saturation: 100 },
  crisp: { exposure: 105, clarity: 118, warmth: 0, saturation: 112 },
  mono: { exposure: 102, clarity: 114, warmth: 0, saturation: 0 },
  duotone: { exposure: 100, clarity: 112, warmth: 10, saturation: 115 },
  cyber: { exposure: 105, clarity: 116, warmth: 0, saturation: 130 },
};

const SHAPE_CLASSES: Record<string, string> = {
  sharp: "rounded-none",
  rounded: "rounded-xl",
  squircle: "rounded-[24px]",
  arch: "rounded-t-[120px] rounded-b-xl",
  capsule: "rounded-[999px]",
  "soft-fade": "rounded-2xl nb-mask-fade",
};

export function shapeClass(shape: string): string {
  return SHAPE_CLASSES[shape] ?? "rounded-xl";
}

export function shadowStyle(image: Pick<PageImage, "shadow" | "accent">): string {
  if (image.shadow === "none") return "none";
  if (image.shadow === "soft") return "0 8px 24px -10px rgba(15,23,42,0.14)";
  if (image.shadow === "elevated") return "0 22px 46px -14px rgba(15,23,42,0.28)";
  return `0 18px 40px -10px ${image.accent}60`;
}

export function filterStyle(f: PageImage["filters"]): string {
  const base = `brightness(${f.exposure}%) contrast(${f.clarity}%) sepia(${f.warmth}%) saturate(${f.saturation}%)`;
  if (f.preset === "mono") return `${base} grayscale(100%)`;
  if (f.preset === "duotone") return `${base} sepia(100%) hue-rotate(205deg) saturate(200%)`;
  if (f.preset === "cyber") return `${base} hue-rotate(155deg) saturate(140%)`;
  return base;
}

/** The nearest harmonic within the tolerance, or null when the width is between them. */
export function snapWidth(pct: number): number | null {
  let best: number | null = null;
  let bestGap = SNAP_TOLERANCE;
  for (const h of SNAP_HARMONICS) {
    const gap = Math.abs(pct - h);
    if (gap <= bestGap) {
      best = h;
      bestGap = gap;
    }
  }
  return best;
}

export function clampWidth(pct: number): number {
  return Math.max(20, Math.min(140, Math.round(pct)));
}

/**
 * Moving a picture between places changes what a sensible width is: floated pictures share the
 * line with text, a breakout runs past the margins, and a centred picture never exceeds the
 * column.
 */
export function widthForAlign(align: ImageAlign, widthPct: number): number {
  if ((align === "float-left" || align === "float-right") && widthPct > 66) return 46;
  if (align === "breakout") return 114;
  if (align === "center" && widthPct > 100) return 100;
  return widthPct;
}

export function toRoman(num: number): string {
  const map: [number, string][] = [
    [10, "X"],
    [9, "IX"],
    [5, "V"],
    [4, "IV"],
    [1, "I"],
  ];
  let out = "";
  let n = num;
  for (const [value, symbol] of map) {
    while (n >= value) {
      out += symbol;
      n -= value;
    }
  }
  return out || String(num);
}

export function formatPageNumber(
  style: string | null,
  index: number,
  total: number,
  labels: { pageOf: (n: number, total: number) => string },
): string {
  if (style === "hidden") return "";
  if (style === "x-slash-y") return `${index + 1} / ${total}`;
  if (style === "roman") return `${toRoman(index + 1)} / ${toRoman(total)}`;
  return labels.pageOf(index + 1, total);
}

/** Words and reading time, counted on the page's text alone. */
export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

export function readingMinutes(words: number): number {
  return Math.max(1, Math.round(words / 200));
}

export function findImage(
  layout: PageLayout,
  imageId: string,
): { image: PageImage; block: PageBlock; inBento: boolean; index: number } | null {
  for (const block of layout.blocks) {
    if (block.type === "flow" && block.image && block.image.id === imageId) {
      return { image: block.image, block, inBento: false, index: 0 };
    }
    if (block.type === "bento") {
      const index = block.images.findIndex((i) => i.id === imageId);
      if (index !== -1) {
        return { image: block.images[index]!, block, inBento: true, index };
      }
    }
  }
  return null;
}

/** Replaces one picture wherever it sits, leaving everything else as it was. */
export function mapImage(
  layout: PageLayout,
  imageId: string,
  change: (image: PageImage) => PageImage,
): PageLayout {
  return {
    ...layout,
    blocks: layout.blocks.map((block) => {
      if (block.type === "flow" && block.image?.id === imageId) {
        return { ...block, image: change(block.image) };
      }
      if (block.type === "bento" && block.images.some((i) => i.id === imageId)) {
        return { ...block, images: block.images.map((i) => (i.id === imageId ? change(i) : i)) };
      }
      return block;
    }),
  };
}

export function mapBlock(
  layout: PageLayout,
  blockId: string,
  change: (block: PageBlock) => PageBlock,
): PageLayout {
  return {
    ...layout,
    blocks: layout.blocks.map((b) => (b.id === blockId ? change(b) : b)),
  };
}

export function newImage(
  asset: { title: string; src: string; accent?: string; caption?: string },
  overrides: Partial<PageImage> = {},
): PageImage {
  return {
    id: newBlockId("img"),
    title: asset.title,
    src: asset.src,
    originalSrc: null,
    markup: null,
    accent: asset.accent ?? "#6366F1",
    caption: asset.caption ?? asset.title,
    align: "center",
    widthPct: 100,
    wrapMargin: 24,
    shadow: "soft",
    shape: "rounded",
    frame: "clean",
    zoom: 1,
    panX: 50,
    panY: 50,
    filters: { exposure: 100, clarity: 100, warmth: 0, saturation: 100, preset: "original" },
    ...overrides,
  };
}

export function newFlowBlock(html = "<p></p>", image: PageImage | null = null): FlowBlock {
  return { type: "flow", id: newBlockId("blk"), image, html };
}

/**
 * Pairing drops one picture onto another: the two leave their flow blocks and become a bento
 * strip where the target sat, the dragged picture on the side it was dropped. A flow block left
 * with neither text nor picture goes.
 */
export function pairImages(
  layout: PageLayout,
  draggedId: string,
  targetId: string,
  side: "left" | "right" = "right",
): PageLayout {
  if (draggedId === targetId) return layout;
  const dragged = findImage(layout, draggedId);
  const target = findImage(layout, targetId);
  if (!dragged || !target || dragged.inBento || target.inBento) return layout;

  const bento: BentoBlock = {
    type: "bento",
    id: newBlockId("bento"),
    images: side === "left" ? [dragged.image, target.image] : [target.image, dragged.image],
    ratios: [50, 50],
    gap: 14,
    height: 250,
  };

  const blocks: PageBlock[] = [];
  for (const block of layout.blocks) {
    if (block.id === target.block.id) {
      blocks.push(bento);
      if (block.type === "flow" && !isEmptyRichText(block.html)) {
        blocks.push({ ...block, image: null });
      }
      continue;
    }
    if (block.id === dragged.block.id) {
      if (block.type === "flow" && !isEmptyRichText(block.html))
        blocks.push({ ...block, image: null });
      continue;
    }
    blocks.push(block);
  }
  return { ...layout, blocks };
}

/** Taking a pair apart puts both pictures back in the flow, where the strip was. */
export function unpairBento(layout: PageLayout, blockId: string): PageLayout {
  const blocks: PageBlock[] = [];
  for (const block of layout.blocks) {
    if (block.id === blockId && block.type === "bento") {
      for (const image of block.images) {
        blocks.push(newFlowBlock("<p></p>", { ...image, align: "center", widthPct: 85 }));
      }
      continue;
    }
    blocks.push(block);
  }
  return { ...layout, blocks };
}

export function splitBento(layout: PageLayout, blockId: string, leftRatio: number): PageLayout {
  const left = Math.max(20, Math.min(80, Math.round(leftRatio)));
  return mapBlock(layout, blockId, (b) =>
    b.type === "bento" ? { ...b, ratios: [left, 100 - left] } : b,
  );
}

export function equalizeBento(layout: PageLayout, blockId: string): PageLayout {
  return splitBento(layout, blockId, 50);
}

export function swapBento(layout: PageLayout, blockId: string): PageLayout {
  return mapBlock(layout, blockId, (b) =>
    b.type === "bento" ? { ...b, images: [...b.images].reverse() } : b,
  );
}

export function newStickyNote(existing: readonly StickyNote[]): StickyNote {
  const offset = (existing.length % 4) * 24;
  return {
    id: newBlockId("sn"),
    colour: "yellow",
    x: 540 + offset,
    y: 90 + offset,
    text: "",
  };
}

/** Where a picture in the text sits in its column, on screen and on paper. */
export function imageStyle(image: PageImage): { style: CSSProperties; spacing: string } {
  if (image.align === "float-left") {
    return {
      style: {
        width: `${Math.min(image.widthPct, 72)}%`,
        float: "left",
        marginRight: `${image.wrapMargin}px`,
        marginBottom: "14px",
      },
      spacing: "",
    };
  }
  if (image.align === "float-right") {
    return {
      style: {
        width: `${Math.min(image.widthPct, 72)}%`,
        float: "right",
        marginLeft: `${image.wrapMargin}px`,
        marginBottom: "14px",
      },
      spacing: "",
    };
  }
  if (image.align === "breakout") {
    return { style: { width: "114%", marginLeft: "-7%" }, spacing: "my-6" };
  }
  return {
    style: { width: `${image.widthPct}%`, marginLeft: "auto", marginRight: "auto" },
    spacing: "my-4",
  };
}
