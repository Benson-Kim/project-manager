"use client";

import {
  useEffect,
  useRef,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { sticky as stickyMessages } from "@/lib/messages/notes";
import { readWrittenText } from "@/lib/sticky/editable-text";
import { STICKY_COLORS, STICKY_COLOR_STYLES, type StickyColor } from "@/lib/sticky/palette";
import { stickyTextParts } from "@/lib/sticky/text-links";

const M = stickyMessages;

/**
 * The words on a note, with a folder path or an address on a line of its own left as a link to
 * follow. The note itself is still plain words: what is read back when the writing stops is the
 * text, so a link can be typed over like anything else.
 */
function StickyWords({ text }: { text: string }) {
  return (
    <>
      {stickyTextParts(text).map((part, index) => {
        if (part.kind === "text") return <span key={index}>{part.value}</span>;
        const target =
          part.kind === "path"
            ? { "data-local-path": part.value }
            : /^mailto:/i.test(part.value)
              ? { href: part.value, rel: "noopener noreferrer" }
              : { href: part.value, target: "_blank", rel: "noopener noreferrer" };
        return (
          <a
            key={index}
            {...target}
            role="link"
            tabIndex={0}
            data-sticky-link={part.kind}
            className="underline-offset-2 hover:underline"
          >
            {part.value}
          </a>
        );
      })}
    </>
  );
}

/**
 * The sticky note, the same one wherever a note is written: paper in the shared palette, a
 * header that drags it and picks its colour, and words typed straight onto it and kept when the
 * writing stops. A note with a place is left exactly where it was put; `left` draws it elsewhere.
 */
export function StickyNote({
  text,
  color,
  readOnly = false,
  x,
  y,
  left,
  autoFocus = false,
  maxLength,
  placeholder = M.placeholder,
  testId,
  className = "",
  heading,
  footer,
  onDragStart,
  onColor,
  onText,
  onRemove,
  onHide,
}: {
  text: string;
  color: StickyColor;
  readOnly?: boolean;
  x?: number;
  y?: number;
  /** The CSS left edge, for a surface that can be narrower than where the note was put. */
  left?: string;
  autoFocus?: boolean;
  maxLength?: number;
  placeholder?: string;
  testId?: string;
  className?: string;
  heading?: ReactNode;
  footer?: ReactNode;
  onDragStart?: (event: ReactPointerEvent) => void;
  onColor?: (color: StickyColor) => void;
  onText?: (text: string) => void;
  onRemove?: () => void;
  /** Folds the note to a mark in its place; it stays, unlike removing it. */
  onHide?: () => void;
}) {
  const body = useRef<HTMLDivElement>(null);
  const deletingRef = useRef(false);
  const deleteResetTimer = useRef<number | null>(null);
  const placed = x !== undefined && y !== undefined;

  useEffect(() => {
    if (autoFocus) body.current?.focus();
  }, [autoFocus]);

  useEffect(() => {
    return () => {
      if (deleteResetTimer.current !== null) window.clearTimeout(deleteResetTimer.current);
    };
  }, []);

  function armDeletingGuard() {
    deletingRef.current = true;
    if (deleteResetTimer.current !== null) window.clearTimeout(deleteResetTimer.current);
    deleteResetTimer.current = window.setTimeout(() => {
      deleteResetTimer.current = null;
      deletingRef.current = false;
    }, 150);
  }

  const tone = STICKY_COLOR_STYLES[color];
  const style: CSSProperties = placed ? { left: left ?? `${x}px`, top: `${y}px` } : {};

  return (
    <div
      data-testid={testId}
      data-sticky-color={color}
      style={style}
      className={`nb-pop w-48 space-y-1.5 rounded-xl border p-2.5 shadow-md ${tone.paperClass} ${
        placed ? "pointer-events-auto absolute" : ""
      } ${className}`}
    >
      {/*
       * The note is taken hold of by the strip across its top. The colours fill the row below
       * it, so a press anywhere there would otherwise both move the note and pick a colour, and
       * the move — to where the note already was — would reach the row first and undo the pick.
       */}
      <div
        data-sticky-grip=""
        aria-hidden="true"
        onPointerDown={readOnly ? undefined : onDragStart}
        className={`-mx-1 -mt-1 flex h-4 items-center justify-center ${
          onDragStart && !readOnly ? "cursor-grab" : ""
        }`}
      >
        {onDragStart && !readOnly ? (
          <span className="h-0.5 w-8 rounded-full bg-current opacity-20" />
        ) : null}
      </div>
      <div className="flex items-start justify-between gap-1 select-none">
        {onColor ? (
          <div className="flex min-w-0 flex-1 flex-wrap items-center">
            {STICKY_COLORS.map((swatch) => (
              <button
                key={swatch}
                type="button"
                disabled={readOnly}
                // Picking a colour must not take the writing focus: a note is kept when the
                // writing stops, and losing focus here would file it away mid-choice.
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => {
                  event.stopPropagation();
                  onColor(swatch);
                }}
                aria-label={STICKY_COLOR_STYLES[swatch].label}
                title={STICKY_COLOR_STYLES[swatch].label}
                className="nb-plain-focus inline-flex size-6 items-center justify-center rounded-full"
              >
                <span
                  aria-hidden="true"
                  style={{ background: STICKY_COLOR_STYLES[swatch].swatchColor }}
                  className={`size-2.5 rounded-full ring-current ${
                    color === swatch ? "ring-2" : ""
                  }`}
                />
              </button>
            ))}
          </div>
        ) : (
          <span aria-hidden="true" />
        )}
        {onHide ? (
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.stopPropagation();
              if (!readOnly && body.current) {
                const written = readWrittenText(body.current).trim();
                const clipped = maxLength ? written.slice(0, maxLength) : written;
                if (clipped !== text) onText?.(clipped);
              }
              onHide();
            }}
            aria-label={M.hide}
            data-testid={testId ? `${testId}-hide` : undefined}
            className="nb-plain-focus inline-flex size-6 shrink-0 items-center justify-center rounded-md text-xs leading-none opacity-50 hover:opacity-100"
          >
            <span aria-hidden="true">–</span>
          </button>
        ) : null}
        {onRemove && !readOnly ? (
          <button
            type="button"
            // Taking the note away must not take the writing focus first: the note is kept when
            // the writing stops, so it would be filed away a moment before it was taken away.
            onMouseDown={(event) => {
              event.preventDefault();
              armDeletingGuard();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") armDeletingGuard();
            }}
            onClick={() => {
              armDeletingGuard();
              onRemove();
            }}
            aria-label={M.remove}
            className="nb-plain-focus inline-flex size-6 shrink-0 items-center justify-center rounded-md text-xs leading-none opacity-50 hover:opacity-100"
          >
            ×
          </button>
        ) : null}
      </div>
      {heading ? <div className="text-xs leading-snug font-semibold">{heading}</div> : null}
      <div
        // Typing rewrites this surface under React. Keying it on the words means a save replaces
        // the whole surface instead of reconciling against what the writer left there.
        key={text}
        ref={body}
        contentEditable={!readOnly}
        suppressContentEditableWarning
        role={readOnly ? undefined : "textbox"}
        aria-multiline="true"
        aria-label={M.body}
        onFocus={() => {
          deletingRef.current = false;
        }}
        onInput={() => {
          deletingRef.current = false;
        }}
        onBlur={(event) => {
          if (deletingRef.current) return;
          // The lines the writer made are kept: a note of several lines is filed away as it
          // was written, and a path or an address on a line of its own is still a link.
          const written = readWrittenText(event.currentTarget).trim();
          onText?.(maxLength ? written.slice(0, maxLength) : written);
        }}
        data-placeholder={placeholder}
        className="nb-sticky-body nb-plain-focus min-h-[36px] text-xs leading-relaxed whitespace-pre-wrap break-words focus:outline-none"
      >
        <StickyWords text={text} />
      </div>
      {footer}
    </div>
  );
}
