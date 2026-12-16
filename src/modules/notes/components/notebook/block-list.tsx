"use client";

import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { RichTextEditor } from "@/components/ui/rich-text/rich-text-editor";
import { notes } from "@/lib/messages/notes";
import type { BentoBlock, PageBlock, PageImage } from "../../schemas/page-layout";
import type { BlockViews } from "./block-views";
import { ImageFrame, type ResizeHandle } from "./image-frame";

/**
 * The page's blocks in order (ADR-0084): flow blocks, where the text runs around a picture that
 * may float, centre or break out of the column, and bento strips, where two pictures share a row
 * with a split anyone can drag.
 */

export interface BlockListProps {
  blocks: readonly PageBlock[];
  noteId: number;
  selectedImageId: string | null;
  croppingImageId: string | null;
  /** The picture a dragged one is hovering over, and the side it would land on. */
  beam: { imageId: string; side: "left" | "right" } | null;
  /** The words of every saved block, rendered on the server: what a read-only page shows. */
  views: BlockViews;
  /** What the find bar opens on, when the page was reached from a search. */
  findSeed?: string;
  readOnly: boolean;
  onBlockHtml: (blockId: string, html: string) => void;
  onSelectImage: (imageId: string | null) => void;
  onCropImage: (imageId: string) => void;
  onCropDone: () => void;
  onResizeStart: (event: ReactPointerEvent, imageId: string, handle: ResizeHandle) => void;
  onPairDragStart: (event: ReactPointerEvent, imageId: string) => void;
  onSplitDragStart: (event: ReactPointerEvent, blockId: string) => void;
  onCaption: (imageId: string, caption: string) => void;
  onPan: (event: ReactPointerEvent, imageId: string) => void;
  onZoom: (imageId: string, delta: number) => void;
  onEqualize: (blockId: string) => void;
  onSwap: (blockId: string) => void;
  onUnpair: (blockId: string) => void;
}

export function BlockList(props: BlockListProps) {
  const { blocks } = props;
  return (
    <>
      {blocks.map((block) =>
        block.type === "bento" ? (
          <BentoSection key={block.id} block={block} {...props} />
        ) : (
          <FlowSection key={block.id} block={block} {...props} />
        ),
      )}
    </>
  );
}

function imageStyle(image: PageImage): { style: CSSProperties; spacing: string } {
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

function FlowSection({
  block,
  noteId,
  selectedImageId,
  croppingImageId,
  beam,
  blocks,
  views,
  findSeed,
  readOnly,
  onBlockHtml,
  onSelectImage,
  onCropImage,
  onCropDone,
  onResizeStart,
  onPairDragStart,
  onCaption,
  onPan,
  onZoom,
}: BlockListProps & { block: PageBlock }) {
  if (block.type !== "flow") return null;
  const image = block.image;
  const cropping = image ? croppingImageId === image.id : false;
  const placement = image ? imageStyle(image) : null;

  return (
    <section className="nb-flow relative">
      {image && placement ? (
        <ImageFrame
          image={image}
          selected={selectedImageId === image.id}
          cropping={cropping}
          dimmed={Boolean(croppingImageId) && !cropping}
          beamSide={beam && beam.imageId === image.id ? beam.side : null}
          inBento={false}
          readOnly={readOnly}
          onSelect={(event) => {
            event.stopPropagation();
            onSelectImage(image.id);
          }}
          onCrop={() => onCropImage(image.id)}
          onCropDone={onCropDone}
          onResizeStart={(event, handle) => onResizeStart(event, image.id, handle)}
          onPairDragStart={(event) => onPairDragStart(event, image.id)}
          onCaptionChange={(caption) => onCaption(image.id, caption)}
          onPanStart={(event) => onPan(event, image.id)}
          onZoom={(event) => onZoom(image.id, event.deltaY > 0 ? -0.08 : 0.08)}
          onZoomStep={(delta) => onZoom(image.id, delta)}
          className={placement.spacing}
          style={placement.style}
        />
      ) : null}

      <div className="nb-rich nb-dim text-slate-700 dark:text-slate-300">
        {readOnly ? (
          (views[block.id] ?? null)
        ) : (
          <RichTextEditor
            name={`note-block-${block.id}`}
            label={notes.pageBody}
            defaultValue={block.html}
            onChange={(html) => onBlockHtml(block.id, html)}
            height="page"
            findReplace
            findSeed={blocks.find((b) => b.type === "flow")?.id === block.id ? findSeed : undefined}
            imageUpload={{ owner: "note", ownerId: noteId }}
          />
        )}
      </div>
    </section>
  );
}

function BentoSection({
  block,
  selectedImageId,
  croppingImageId,
  readOnly,
  onSelectImage,
  onCropImage,
  onCropDone,
  onSplitDragStart,
  onCaption,
  onPan,
  onZoom,
  onEqualize,
  onSwap,
  onUnpair,
}: BlockListProps & { block: PageBlock }) {
  if (block.type !== "bento") return null;
  const bento: BentoBlock = block;
  const count = bento.images.length;
  const anySelected = bento.images.some((i) => i.id === selectedImageId);
  const dimmed = Boolean(croppingImageId) && !bento.images.some((i) => i.id === croppingImageId);

  return (
    <section className={`group/bento relative my-6 ${dimmed ? "nb-dim" : ""}`}>
      {readOnly ? null : (
        <div
          onClick={(e) => e.stopPropagation()}
          className={`nb-no-print absolute -top-8 right-0 z-30 flex items-center gap-1 text-[11px] transition-opacity group-hover/bento:opacity-100 group-focus-within/bento:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 ${
            anySelected ? "opacity-100" : "opacity-0"
          }`}
        >
          <span className="mr-1 font-mono text-[10px] text-slate-400">
            {bento.ratios.map((r) => `${Math.round(r)}%`).join(" / ")}
          </span>
          <button
            type="button"
            onClick={() => onEqualize(bento.id)}
            className="inline-flex min-h-6 min-w-6 items-center justify-center rounded-md border border-slate-200 bg-white/90 px-2 py-0.5 text-slate-600 shadow-sm dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
          >
            {notes.equalize}
          </button>
          <button
            type="button"
            onClick={() => onSwap(bento.id)}
            className="inline-flex min-h-6 min-w-6 items-center justify-center rounded-md border border-slate-200 bg-white/90 px-2 py-0.5 text-slate-600 shadow-sm dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
          >
            {notes.swap}
          </button>
          <button
            type="button"
            onClick={() => onUnpair(bento.id)}
            className="inline-flex min-h-6 min-w-6 items-center justify-center rounded-md border border-slate-200 bg-white/90 px-2 py-0.5 text-rose-500 shadow-sm dark:border-slate-700 dark:bg-slate-800"
          >
            {notes.unpair}
          </button>
        </div>
      )}

      <div
        id={`nb-strip-${bento.id}`}
        className="flex w-full items-stretch"
        style={{ height: `${bento.height}px` }}
      >
        {bento.images.map((image, index) => {
          const ratio = bento.ratios[index] ?? 100 / count;
          const cropping = croppingImageId === image.id;
          return (
            <ImageFrameWithSplit
              key={image.id}
              image={image}
              ratio={ratio}
              gap={bento.gap}
              count={count}
              last={index === count - 1}
              selected={selectedImageId === image.id}
              cropping={cropping}
              readOnly={readOnly}
              onSelect={() => onSelectImage(image.id)}
              onCrop={() => onCropImage(image.id)}
              onCropDone={onCropDone}
              onCaption={(caption) => onCaption(image.id, caption)}
              onPan={(event) => onPan(event, image.id)}
              onZoom={(delta) => onZoom(image.id, delta)}
              onSplitDragStart={(event) => onSplitDragStart(event, bento.id)}
            />
          );
        })}
      </div>
    </section>
  );
}

function ImageFrameWithSplit({
  image,
  ratio,
  gap,
  count,
  last,
  selected,
  cropping,
  readOnly,
  onSelect,
  onCrop,
  onCropDone,
  onCaption,
  onPan,
  onZoom,
  onSplitDragStart,
}: {
  image: PageImage;
  ratio: number;
  gap: number;
  count: number;
  last: boolean;
  selected: boolean;
  cropping: boolean;
  readOnly: boolean;
  onSelect: () => void;
  onCrop: () => void;
  onCropDone: () => void;
  onCaption: (caption: string) => void;
  onPan: (event: ReactPointerEvent) => void;
  onZoom: (delta: number) => void;
  onSplitDragStart: (event: ReactPointerEvent) => void;
}) {
  return (
    <>
      <ImageFrame
        image={image}
        selected={selected}
        cropping={cropping}
        dimmed={false}
        inBento
        readOnly={readOnly}
        onSelect={(event) => {
          event.stopPropagation();
          onSelect();
        }}
        onCrop={onCrop}
        onCropDone={onCropDone}
        onCaptionChange={onCaption}
        onPanStart={onPan}
        onZoom={(event) => onZoom(event.deltaY > 0 ? -0.08 : 0.08)}
        onZoomStep={onZoom}
        style={{ flex: `0 0 calc(${ratio}% - ${((count - 1) * gap) / count}px)` }}
      />
      {last || readOnly ? null : (
        <div
          onPointerDown={onSplitDragStart}
          title={notes.rebalance}
          className="group/split relative z-30 flex shrink-0 cursor-col-resize items-center justify-center after:absolute after:inset-y-0 after:-inset-x-2 after:content-['']"
          style={{ width: `${gap}px` }}
        >
          <div className="h-10 w-1 rounded-full bg-slate-300/70 transition-all group-hover/split:h-16 group-hover/split:bg-brand-500 dark:bg-slate-700" />
        </div>
      )}
    </>
  );
}
