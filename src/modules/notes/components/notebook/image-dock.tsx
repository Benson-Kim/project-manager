"use client";

import { notes as notesMessages } from "@/lib/messages/notes";
import {
  IMAGE_ALIGNS,
  IMAGE_FRAMES,
  IMAGE_PRESETS,
  IMAGE_SHADOWS,
  IMAGE_SHAPES,
  type ImageAlign,
  type ImageFrame,
  type ImagePreset,
  type ImageShadow,
  type ImageShape,
  type PageImage,
} from "../../schemas/page-layout";
import { OPTICAL_PRESETS } from "../../notebook/page-model";

const M = notesMessages;

const ALIGN_LABELS: Record<ImageAlign, string> = {
  "float-left": M.floatLeft,
  center: M.alignCentre,
  "float-right": M.floatRight,
  breakout: M.breakout,
};

const SHADOW_LABELS: Record<ImageShadow, string> = {
  none: M.shadowNone,
  soft: M.shadowSoft,
  elevated: M.shadowDeep,
  ambient: M.shadowGlow,
};

const SHAPE_LABELS: Record<ImageShape, string> = {
  sharp: M.shapeSharp,
  rounded: M.shapeRounded,
  squircle: M.shapeSquircle,
  arch: M.shapeArch,
  capsule: M.shapePill,
  "soft-fade": M.shapeFade,
};

const FRAME_LABELS: Record<ImageFrame, string> = {
  clean: M.frameClean,
  "glass-rim": M.frameGlass,
  browser: M.frameWindow,
  editorial: M.frameCaption,
};

const PRESET_LABELS: Record<ImagePreset, string> = {
  original: M.presetOriginal,
  crisp: M.presetCrisp,
  mono: M.presetMono,
  duotone: M.presetDuotone,
  cyber: M.presetCyber,
};

const ALIGN_ICONS: Record<ImageAlign, React.ReactNode> = {
  "float-left": (
    <>
      <rect x="3" y="4" width="9" height="9" rx="1.5" />
      <line x1="15" y1="6" x2="21" y2="6" />
      <line x1="15" y1="10" x2="21" y2="10" />
      <line x1="3" y1="17" x2="21" y2="17" />
    </>
  ),
  center: (
    <>
      <rect x="6" y="4" width="12" height="10" rx="1.5" />
      <line x1="4" y1="18" x2="20" y2="18" />
    </>
  ),
  "float-right": (
    <>
      <rect x="12" y="4" width="9" height="9" rx="1.5" />
      <line x1="3" y1="6" x2="9" y2="6" />
      <line x1="3" y1="10" x2="9" y2="10" />
      <line x1="3" y1="17" x2="21" y2="17" />
    </>
  ),
  breakout: (
    <>
      <rect x="2" y="5" width="20" height="10" rx="1.5" />
      <line x1="6" y1="19" x2="18" y2="19" />
    </>
  ),
};

export interface ImageDockProps {
  image: PageImage;
  inBento: boolean;
  at: { left: number; top: number };
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  onAlign: (align: ImageAlign) => void;
  onStyle: (key: "shadow" | "shape" | "frame" | "wrapMargin", value: string | number) => void;
  onFilter: (key: "exposure" | "clarity" | "warmth", value: number) => void;
  onPreset: (
    preset: ImagePreset,
    values: { exposure: number; clarity: number; warmth: number; saturation: number },
  ) => void;
  onCrop: () => void;
  onMarkUp: () => void;
  onPair: () => void;
  /** Off the text and onto the page, to be put anywhere and grouped with shapes. */
  onFree: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

/**
 * The quiet dock that follows the selected picture (ADR-0084): where it sits, crop, mark up
 * (ADR-0087), the style and optics inspector, pairing, download, duplicate and delete. A picture inside a pair cannot be moved around
 * the column, so those controls rest.
 */
export function ImageDock({
  image,
  inBento,
  at,
  inspectorOpen,
  onToggleInspector,
  onAlign,
  onStyle,
  onFilter,
  onPreset,
  onCrop,
  onMarkUp,
  onPair,
  onFree,
  onDuplicate,
  onDelete,
}: ImageDockProps) {
  const pill = (active: boolean, label: string, onClick: () => void) => (
    <button
      key={label}
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`min-h-6 rounded-lg border px-2 py-1 transition-colors ${
        active
          ? "border-transparent bg-slate-900 text-white dark:bg-brand-600"
          : "border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300"
      }`}
    >
      {label}
    </button>
  );

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="nb-no-print fixed z-40 max-w-[calc(100vw-1.5rem)] transition-opacity duration-150"
      style={{ left: at.left, top: at.top }}
    >
      <div className="nb-glass flex max-w-full items-center gap-0.5 overflow-x-auto rounded-2xl p-1 text-xs">
        <div className="flex items-center gap-0.5 border-r border-slate-200/70 pr-1 dark:border-slate-700/70">
          {IMAGE_ALIGNS.map((align) => (
            <button
              key={align}
              type="button"
              disabled={inBento}
              onClick={() => onAlign(align)}
              aria-label={ALIGN_LABELS[align]}
              aria-pressed={!inBento && image.align === align}
              title={ALIGN_LABELS[align]}
              className={`inline-flex min-h-mini min-w-mini items-center justify-center rounded-xl p-1.5 transition-colors ${
                !inBento && image.align === align
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              } ${inBento ? "opacity-35" : ""}`}
            >
              <svg
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                aria-hidden="true"
              >
                {ALIGN_ICONS[align]}
              </svg>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-0.5 border-r border-slate-200/70 pr-1 dark:border-slate-700/70">
          <button
            type="button"
            onClick={onCrop}
            className="min-h-mini rounded-xl px-2 py-1.5 text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {M.crop}
          </button>
          <button
            type="button"
            onClick={onMarkUp}
            data-testid="picture-mark-up"
            className="min-h-mini rounded-xl px-2 py-1.5 text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {M.markUp}
          </button>
          <button
            type="button"
            onClick={onToggleInspector}
            aria-expanded={inspectorOpen}
            className="min-h-mini rounded-xl px-2 py-1.5 text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {M.styleAndOptics}
          </button>
          {inBento ? null : (
            <button
              type="button"
              onClick={onPair}
              className="min-h-mini rounded-xl px-2 py-1.5 font-medium text-brand-600 hover:bg-brand-50 dark:text-brand-400 dark:hover:bg-brand-600/20"
            >
              {M.pair.replace("⋮⋮ ", "")}
            </button>
          )}
          {inBento ? null : (
            <button
              type="button"
              onClick={onFree}
              data-testid="picture-onto-page"
              className="min-h-mini rounded-xl px-2 py-1.5 whitespace-nowrap text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {M.pictureOntoPage}
            </button>
          )}
        </div>

        <div className="flex items-center gap-0.5">
          <a
            href={image.src}
            download={image.title || true}
            aria-label={M.downloadPicture}
            data-testid="picture-download"
            className="inline-flex min-h-mini min-w-mini items-center justify-center rounded-xl p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <svg
              className="h-3.5 w-3.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path d="M12 3v12" />
              <polyline points="7 10 12 15 17 10" />
              <path d="M4 19h16" />
            </svg>
          </a>
          <button
            type="button"
            onClick={onDuplicate}
            aria-label={M.duplicate}
            title={M.duplicate}
            className="inline-flex min-h-mini min-w-mini items-center justify-center rounded-xl p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <svg
              className="h-3.5 w-3.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <rect x="9" y="9" width="13" height="13" rx="2" />
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
            </svg>
          </button>
          <button
            type="button"
            onClick={onDelete}
            aria-label={M.deletePicture}
            title={M.deletePicture}
            className="inline-flex min-h-mini min-w-mini items-center justify-center rounded-xl p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15"
          >
            <svg
              className="h-3.5 w-3.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <polyline points="3 6 5 6 21 6" />
              <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
            </svg>
          </button>
        </div>
      </div>

      {inspectorOpen ? (
        <div className="nb-glass nb-pop mt-2 max-h-[65vh] w-80 max-w-[calc(100vw-1.5rem)] space-y-3.5 overflow-y-auto rounded-2xl p-4 text-xs">
          {!inBento && (image.align === "float-left" || image.align === "float-right") ? (
            <div className="space-y-1 border-b border-slate-200/70 pb-2.5 dark:border-slate-700/70">
              <div className="flex justify-between font-medium">
                <span>{M.wrapMargin}</span>
                <span className="tabular-nums text-slate-500">{image.wrapMargin}px</span>
              </div>
              <input
                type="range"
                min={8}
                max={40}
                value={image.wrapMargin}
                onChange={(e) => onStyle("wrapMargin", Number(e.target.value))}
                className="w-full accent-brand-600"
                aria-label={M.wrapMargin}
              />
            </div>
          ) : null}

          <div className="space-y-1.5">
            <span className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
              {M.shadow}
            </span>
            <div className="grid grid-cols-4 gap-1">
              {IMAGE_SHADOWS.map((shadow) =>
                pill(image.shadow === shadow, SHADOW_LABELS[shadow], () =>
                  onStyle("shadow", shadow),
                ),
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
              {M.shape}
            </span>
            <div className="grid grid-cols-3 gap-1">
              {IMAGE_SHAPES.map((shape) =>
                pill(image.shape === shape, SHAPE_LABELS[shape], () => onStyle("shape", shape)),
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
              {M.frame}
            </span>
            <div className="grid grid-cols-2 gap-1">
              {IMAGE_FRAMES.map((frame) =>
                pill(image.frame === frame, FRAME_LABELS[frame], () => onStyle("frame", frame)),
              )}
            </div>
          </div>

          <div className="space-y-1.5 border-t border-slate-200/70 pt-2 dark:border-slate-700/70">
            <span className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
              {M.optics}
            </span>
            <div className="flex flex-wrap gap-1">
              {IMAGE_PRESETS.map((preset) =>
                pill(image.filters.preset === preset, PRESET_LABELS[preset], () =>
                  onPreset(preset, OPTICAL_PRESETS[preset]),
                ),
              )}
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <Slider
              label={M.exposure}
              value={image.filters.exposure}
              min={60}
              max={150}
              onChange={(v) => onFilter("exposure", v)}
            />
            <Slider
              label={M.clarity}
              value={image.filters.clarity}
              min={60}
              max={150}
              onChange={(v) => onFilter("clarity", v)}
            />
            <Slider
              label={M.warmth}
              value={image.filters.warmth}
              min={0}
              max={80}
              onChange={(v) => onFilter("warmth", v)}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return (
    <div>
      <div className="flex justify-between text-slate-500">
        <span>{label}</span>
        <span className="tabular-nums">{value}%</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-brand-600"
        aria-label={label}
      />
    </div>
  );
}
