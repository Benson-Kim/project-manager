import { sticky } from "@/lib/messages/notes";
import { stickyLeft } from "@/lib/sticky/palette";
import { STICKY_COLOR_STYLES } from "@/lib/sticky/palette";
import type { StickyColor } from "../schemas/location";

export type StickyMarkKind = "note" | "waiting" | "more";
export type StickyMarkSize = "inline" | "strip" | "dock";

const SIZE_CLASS: Record<StickyMarkSize, string> = {
  inline: "size-5",
  strip: "size-7",
  dock: "size-9",
};

export const STICKY_MARK_TRIGGER =
  "group relative inline-flex min-h-6 min-w-6 shrink-0 items-center justify-center rounded-sm after:absolute after:-inset-1 after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";

const LIFT_CLASS =
  "rotate-1 drop-shadow-sm transition group-hover:rotate-0 group-hover:drop-shadow-md group-focus-visible:rotate-0 group-focus-visible:drop-shadow-md motion-reduce:transition-none";

const FOLDED_FACE = "rounded-[2px] [clip-path:polygon(0_0,100%_0,100%_68%,68%_100%,0_100%)]";
const FOLD_CORNER =
  "absolute right-0 bottom-0 size-[32%] rounded-tl-[2px] [clip-path:polygon(0_0,100%_0,0_100%)]";

export interface StickyMarkProps {
  kind: StickyMarkKind;
  color: StickyColor;
  size?: StickyMarkSize;
  count?: number;
  className?: string;
}

export function StickyMark({
  kind,
  color,
  size = "inline",
  count,
  className = "",
}: StickyMarkProps) {
  const tone = STICKY_COLOR_STYLES[color];
  const folded = kind !== "waiting";
  return (
    <span
      aria-hidden="true"
      data-sticky-mark={kind}
      data-sticky-color={color}
      style={{ color: tone.inkColor }}
      className={`relative inline-block shrink-0 ${SIZE_CLASS[size]} ${folded ? LIFT_CLASS : ""} ${className}`}
    >
      <span
        className={`absolute inset-0 flex items-center justify-center overflow-hidden text-[10px] font-semibold leading-none ${tone.paperClass} ${folded ? FOLDED_FACE : "border-2 border-dashed"}`}
      >
        {count ? `+${count}` : null}
      </span>
      {folded ? (
        <span
          className={FOLD_CORNER}
          style={{ background: `color-mix(in srgb, ${tone.swatchColor}, black 28%)` }}
        />
      ) : null}
    </span>
  );
}

/**
 * A note folded away: a small note in its own colour, sitting where the note was put. Pressing
 * it opens the note again.
 */
export function FoldedNote({
  label,
  color,
  x,
  y,
  left = stickyLeft(x),
  testId,
  onOpen,
}: {
  label: string;
  color: StickyColor;
  x: number;
  y: number;
  /** The mark's left edge, where it is not the note's own. */
  left?: string;
  testId?: string;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={sticky.show(label)}
      title={sticky.show(label)}
      onClick={onOpen}
      style={{ left, top: `${y}px` }}
      className={`${STICKY_MARK_TRIGGER} pointer-events-auto absolute size-6 items-center justify-center`}
    >
      <StickyMark kind="note" color={color} />
    </button>
  );
}
