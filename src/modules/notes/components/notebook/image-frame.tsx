"use client";

import type { CSSProperties, PointerEvent as ReactPointerEvent, WheelEvent } from "react";
import { notes } from "@/lib/messages/notes";
import type { PageImage } from "../../schemas/page-layout";
import { filterStyle, shadowStyle, shapeClass } from "../../notebook/page-model";

/**
 * One picture on the page (ADR-0084): its frame, its shape and shadow, its optics, and — when it
 * is the selected one — the pills and arcs that resize it and the grip that pairs it. While the
 * viewfinder is open on this picture, dragging pans the crop and the wheel zooms it.
 */

export type ResizeHandle = "left" | "right" | "bl" | "br";

export interface ImageFrameProps {
  image: PageImage;
  selected: boolean;
  cropping: boolean;
  /** Dimmed because another picture is being cropped. */
  dimmed: boolean;
  /** The side a dragged picture would land on, while one is being dropped onto this one. */
  beamSide?: "left" | "right" | null;
  inBento: boolean;
  readOnly: boolean;
  onSelect: (event: ReactPointerEvent | React.MouseEvent) => void;
  onCrop: () => void;
  onResizeStart?: (event: ReactPointerEvent, handle: ResizeHandle) => void;
  onPairDragStart?: (event: ReactPointerEvent) => void;
  onCaptionChange?: (caption: string) => void;
  onPanStart?: (event: ReactPointerEvent) => void;
  onZoom?: (event: WheelEvent) => void;
  onCropDone?: () => void;
  onZoomStep?: (delta: number) => void;
  style?: CSSProperties;
  className?: string;
}

export function ImageFrame({
  image,
  selected,
  cropping,
  dimmed,
  beamSide = null,
  inBento,
  readOnly,
  onSelect,
  onCrop,
  onResizeStart,
  onPairDragStart,
  onCaptionChange,
  onPanStart,
  onZoom,
  onCropDone,
  onZoomStep,
  style,
  className,
}: ImageFrameProps) {
  const shape = shapeClass(image.shape);
  return (
    <figure
      id={`nb-frame-${image.id}`}
      data-img-id={image.id}
      data-standalone={!inBento}
      tabIndex={!readOnly && !cropping ? 0 : undefined}
      onClick={onSelect}
      onDoubleClick={onCrop}
      onKeyDown={(event) => {
        if (
          !readOnly &&
          !cropping &&
          event.target === event.currentTarget &&
          (event.key === "Enter" || event.key === "F2")
        ) {
          event.preventDefault();
          onCrop();
        }
      }}
      className={[
        "nb-frame group cursor-pointer select-none",
        shape,
        selected ? "is-selected" : "",
        dimmed ? "nb-dim" : "",
        inBento ? "relative h-full min-w-[100px]" : "",
        className ?? "",
      ]
        .filter(Boolean)
        .join(" ")}
      style={style}
    >
      {beamSide ? (
        <span className="nb-beam" style={beamSide === "left" ? { left: -4 } : { right: -4 }} />
      ) : null}

      {!cropping && !inBento && !readOnly ? (
        <div
          onPointerDown={onPairDragStart}
          title={notes.pairHint}
          className="absolute top-2 left-1/2 z-30 inline-flex min-h-6 -translate-x-1/2 cursor-grab items-center rounded-full bg-slate-900/70 px-2 py-0.5 text-[10px] text-white opacity-0 backdrop-blur-md transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
        >
          {notes.pair}
        </div>
      ) : null}

      {!cropping && !readOnly ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onSelect(event);
            onCrop();
          }}
          aria-label={notes.crop}
          className={`absolute top-2 right-2 z-30 inline-flex min-h-6 items-center rounded-full bg-slate-900/70 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-md transition-opacity hover:bg-slate-900/90 ${
            selected
              ? "opacity-100"
              : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
          }`}
        >
          {notes.crop}
        </button>
      ) : null}

      <div
        className={[
          "relative flex w-full flex-col overflow-hidden",
          inBento ? "h-full" : "",
          shape,
          image.frame === "glass-rim" ? "nb-glass-rim" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        style={{ boxShadow: shadowStyle(image) }}
      >
        {image.frame === "browser" ? (
          <div className="flex h-6 shrink-0 items-center gap-1.5 border-b border-slate-200/80 bg-slate-100 px-2.5 dark:border-slate-700 dark:bg-slate-800">
            <span className="h-2 w-2 rounded-full bg-rose-400" />
            <span className="h-2 w-2 rounded-full bg-amber-400" />
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
          </div>
        ) : null}

        <div
          className={`relative flex-1 overflow-hidden ${cropping ? "cursor-grab" : ""}`}
          onPointerDown={cropping ? onPanStart : undefined}
          onWheel={cropping ? onZoom : undefined}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={image.src}
            alt={image.title || image.caption || ""}
            draggable={false}
            className="block h-full w-full select-none object-cover"
            style={{
              filter: filterStyle(image.filters),
              transform: `scale(${image.zoom})`,
              objectPosition: `${image.panX}% ${image.panY}%`,
            }}
          />

          {image.frame === "editorial" ? (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute inset-x-0 bottom-0 z-20 bg-slate-950/55 px-3 py-2 text-[11px] text-white backdrop-blur-md"
            >
              <div
                role="textbox"
                aria-label={notes.frameCaption}
                aria-readonly={readOnly || undefined}
                contentEditable={!readOnly}
                suppressContentEditableWarning
                onBlur={(e) => onCaptionChange?.(e.currentTarget.textContent?.trim() ?? "")}
                className="truncate focus:outline-none"
              >
                {image.caption}
              </div>
            </div>
          ) : null}

          {cropping ? (
            <>
              <div className="pointer-events-none absolute inset-0 z-30 grid grid-cols-3 grid-rows-3 border border-cyan-400/50">
                <div className="border-r border-b border-white/25" />
                <div className="border-r border-b border-white/25" />
                <div className="border-b border-white/25" />
                <div className="border-r border-b border-white/25" />
                <div className="border-r border-b border-white/25" />
                <div className="border-b border-white/25" />
                <div className="border-r border-white/25" />
                <div className="border-r border-white/25" />
                <div />
              </div>
              <div
                onClick={(e) => e.stopPropagation()}
                className="nb-glass absolute bottom-2.5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-xl px-2.5 py-1 text-[11px]"
              >
                <button
                  type="button"
                  onClick={() => onZoomStep?.(-0.1)}
                  className="inline-flex min-h-6 min-w-6 items-center justify-center px-1 text-slate-600 dark:text-slate-300"
                  aria-label={notes.zoomOut}
                >
                  −
                </button>
                <span className="tabular-nums text-slate-500">{Math.round(image.zoom * 100)}%</span>
                <button
                  type="button"
                  onClick={() => onZoomStep?.(0.1)}
                  className="inline-flex min-h-6 min-w-6 items-center justify-center px-1 text-slate-600 dark:text-slate-300"
                  aria-label={notes.zoomIn}
                >
                  +
                </button>
                <button
                  type="button"
                  onClick={onCropDone}
                  className="inline-flex min-h-6 items-center rounded-lg bg-slate-900 px-2 py-0.5 font-medium text-white dark:bg-brand-600"
                >
                  {notes.cropDone}
                </button>
              </div>
            </>
          ) : null}
        </div>
      </div>

      {!cropping && !inBento && !readOnly ? (
        <>
          <div className="nb-pill nb-pill-left" onPointerDown={(e) => onResizeStart?.(e, "left")} />
          <div
            className="nb-pill nb-pill-right"
            onPointerDown={(e) => onResizeStart?.(e, "right")}
          />
          <div className="nb-arc nb-arc-bl" onPointerDown={(e) => onResizeStart?.(e, "bl")} />
          <div className="nb-arc nb-arc-br" onPointerDown={(e) => onResizeStart?.(e, "br")} />
        </>
      ) : null}
    </figure>
  );
}
