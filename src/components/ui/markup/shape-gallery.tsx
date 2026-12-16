"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Chevron } from "@/components/ui/chevron";
import { usePopoverPlacement } from "@/components/ui/popover-placement";
import { ToolbarHint } from "@/components/ui/rich-text/toolbar-hint";
import { markup as markupMessages } from "@/lib/messages/diagrams";
import {
  GALLERY,
  GALLERY_GROUPS,
  galleryItem,
  lineAngles,
  linePath,
  galleryName,
  SHAPES,
  type GalleryItem,
} from "@/lib/markup/shape-catalogue";

const T = markupMessages;

/** Little drawings for the tools that sit among the shapes. */
const TOOL_PATHS: Record<"pen" | "highlight" | "text", string> = {
  text: "M8 8H92V92H8ZM30 30H70M50 30V72",
  pen: "M10 80C25 40 40 95 55 55S85 20 92 30",
  highlight: "M62 10L90 38L44 84H16V56ZM8 96H92",
};

/** The head of a line's icon: a small filled triangle at (x, y) pointing along `angle`. */
function head(x: number, y: number, angle: number): string {
  const size = 22;
  const a = [x - size * Math.cos(angle - 0.45), y - size * Math.sin(angle - 0.45)];
  const b = [x - size * Math.cos(angle + 0.45), y - size * Math.sin(angle + 0.45)];
  return `M${x} ${y}L${a[0]} ${a[1]}L${b[0]} ${b[1]}Z`;
}

/** A gallery choice drawn from the same outline the picture uses. */
export function GalleryIcon({
  item,
  className = "size-5",
}: {
  item: GalleryItem;
  className?: string;
}) {
  const stroke = {
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.4,
    strokeLinejoin: "round" as const,
    strokeLinecap: "round" as const,
    vectorEffect: "non-scaling-stroke" as const,
  };
  let body: React.ReactNode;
  if (item.type === "shape") {
    const def = SHAPES[item.shape];
    body = (
      <>
        <path d={def.d} {...stroke} fillRule={"evenOdd" in def ? "evenodd" : "nonzero"} />
        {"detail" in def ? <path d={def.detail} {...stroke} /> : null}
      </>
    );
  } else if (item.type === "line") {
    const [x1, y1, x2, y2] = [8, 92, 92, 8];
    const angles = lineAngles(x1, y1, x2, y2, item.route);
    body = (
      <>
        <path d={linePath(x1, y1, x2, y2, item.route)} {...stroke} />
        {item.heads !== "none" ? <path d={head(x2, y2, angles.end)} fill="currentColor" /> : null}
        {item.heads === "both" ? <path d={head(x1, y1, angles.start)} fill="currentColor" /> : null}
      </>
    );
  } else {
    body = <path d={TOOL_PATHS[item.tool]} {...stroke} />;
  }
  return (
    <svg viewBox="-6 -6 112 112" className={className} aria-hidden="true">
      {body}
    </svg>
  );
}

/**
 * Arrow keys move through the grid by where the buttons sit on screen, so up and down land on the
 * button above or below even where one section is shorter than the next; Home and End jump to the
 * first and last.
 */
function moveFocus(event: React.KeyboardEvent, panel: HTMLElement) {
  const buttons = [...panel.querySelectorAll<HTMLButtonElement>("button[data-gallery-item]")];
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (index === -1) return;
  let next: HTMLButtonElement | undefined;
  if (event.key === "ArrowRight") next = buttons[index + 1];
  else if (event.key === "ArrowLeft") next = buttons[index - 1];
  else if (event.key === "Home") next = buttons[0];
  else if (event.key === "End") next = buttons.at(-1);
  else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    const here = buttons[index]!.getBoundingClientRect();
    const down = event.key === "ArrowDown";
    let best = Infinity;
    for (const button of buttons) {
      const box = button.getBoundingClientRect();
      const dy = down ? box.top - here.bottom : here.top - box.bottom;
      if (dy < -2) continue;
      const score = dy * 1000 + Math.abs(box.left - here.left);
      if (score < best) {
        best = score;
        next = button;
      }
    }
  } else return;
  event.preventDefault();
  next?.focus();
}

/** A gallery choice under the pointer or focus: it shows its name (ADR-0087). */
const galleryButton = (target: EventTarget | null): HTMLElement | null =>
  target instanceof Element ? target.closest<HTMLElement>("button[data-gallery-item]") : null;

/**
 * The Shapes button and its gallery (ADR-0087): recently used, then basic shapes, lines, block
 * arrows, callouts, symbols, flowchart, and stars and banners, each drawn as it will be drawn on
 * the picture. The button shows the shape last picked.
 */
export function ShapeGallery({
  current,
  active,
  recent,
  open,
  onOpenChange,
  onPick,
  shortcuts = {},
  className,
  withTools = true,
  showLabel = true,
  triggerShortcut = "S",
  testId = "markup-shapes",
}: {
  current: GalleryItem;
  /** A shape or a line is the tool in use. */
  active: boolean;
  recent: readonly string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (item: GalleryItem) => void;
  /** The keys that pick a choice straight from the editor, by gallery key, for its hover name. */
  shortcuts?: Record<string, string>;
  className: string;
  /** The pen, highlighter and text among the lines; a text's toolbar inserts shapes only. */
  withTools?: boolean;
  /** The button's name shown beside its icon; a text's toolbar shows the icon alone. */
  showLabel?: boolean;
  /** The key that opens the gallery; null where there is none. */
  triggerShortcut?: string | null;
  testId?: string;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [returnFocus, setReturnFocus] = useState(false);
  usePopoverPlacement(triggerRef, panelRef, open, { align: "start", fit: true, maxHeight: 520 });

  useEffect(() => {
    if (!open) {
      if (returnFocus) triggerRef.current?.focus();
      return;
    }
    // Focus lands on the shape in use, or the first one.
    const panel = panelRef.current;
    const chosen =
      panel?.querySelector<HTMLElement>(`button[data-gallery-item="${current.key}"]`) ??
      panel?.querySelector<HTMLElement>("button[data-gallery-item]");
    chosen?.focus();
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panel?.contains(target) && !triggerRef.current?.contains(target)) onOpenChange(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = (refocus: boolean) => {
    setReturnFocus(refocus);
    onOpenChange(false);
  };

  const recentItems = recent
    .map(galleryItem)
    .filter((item): item is GalleryItem => item !== null && (withTools || item.type !== "tool"));
  const sections: { id: string; title: string; items: readonly GalleryItem[] }[] = [
    ...(recentItems.length > 0
      ? [{ id: "recent", title: T.gallery.recent, items: recentItems }]
      : []),
    ...GALLERY_GROUPS.map((group) => ({
      id: group,
      title: T.gallery[group],
      items: withTools ? GALLERY[group] : GALLERY[group].filter((item) => item.type !== "tool"),
    })),
  ];

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-pressed={active}
        aria-label={T.shapes}
        aria-keyshortcuts={triggerShortcut ?? undefined}
        data-testid={testId}
        onClick={() => {
          setReturnFocus(false);
          onOpenChange(!open);
        }}
        className={className}
      >
        <GalleryIcon item={current} className="size-4 shrink-0" />
        {showLabel ? <span aria-hidden="true">{T.shapes}</span> : null}
        <Chevron open={open} />
      </button>
      {open ? (
        <div
          ref={panelRef}
          role="dialog"
          aria-labelledby={titleId}
          data-testid="shape-gallery"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              close(true);
              return;
            }
            moveFocus(event, panelRef.current!);
          }}
          className="fixed z-(--z-dropdown) flex w-[23rem] max-w-[calc(100vw-1rem)] flex-col rounded-xl border border-line bg-surface shadow-lg"
        >
          <ToolbarHint toolbar={panelRef} controlOf={galleryButton} />
          <h2 id={titleId} className="sr-only">
            {T.shapes}
          </h2>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 [scrollbar-gutter:stable]">
            {sections.map((section, i) => (
              <div
                key={section.id}
                role="group"
                aria-labelledby={`${titleId}-${section.id}`}
                className={i > 0 ? "mt-3 border-t border-line pt-3" : ""}
              >
                <h3
                  id={`${titleId}-${section.id}`}
                  className="mb-1.5 text-xs font-semibold text-ink"
                >
                  {section.title}
                </h3>
                <div className="grid grid-cols-10 gap-0.5">
                  {section.items.map((item) => (
                    <button
                      key={`${section.id}-${item.key}`}
                      type="button"
                      data-gallery-item={item.key}
                      aria-label={T.shapeNames[galleryName(item)] ?? item.key}
                      aria-keyshortcuts={shortcuts[item.key]}
                      aria-pressed={active && item.key === current.key}
                      onClick={() => {
                        onPick(item);
                        close(true);
                      }}
                      className={`inline-flex aspect-square w-full items-center justify-center rounded-md text-ink transition-colors duration-(--duration-fast) hover:bg-surface-sunken focus-visible:bg-accent-soft focus-visible:text-accent focus-visible:outline-none ${
                        active && item.key === current.key ? "bg-accent-soft text-accent" : ""
                      }`}
                    >
                      <GalleryIcon item={item} />
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </>
  );
}
