import type { StickyColor } from "../schemas/location";
import { STICKY_COLOR_STYLES } from "@/lib/sticky/palette";

export type StickyMarkKind = "linked" | "waiting" | "more";
export type StickyMarkSize = "inline" | "strip" | "dock";

const SIZE_CLASS: Record<StickyMarkSize, string> = {
  inline: "size-5",
  strip: "size-7",
  dock: "size-9",
};

export const STICKY_MARK_TRIGGER =
  "group inline-flex shrink-0 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";

const LIFT_CLASS =
  "rotate-1 drop-shadow-sm transition group-hover:rotate-0 group-hover:drop-shadow-md group-focus-visible:rotate-0 group-focus-visible:drop-shadow-md motion-reduce:transition-none";

const FOLDED_FACE = "[clip-path:polygon(0_0,70%_0,100%_30%,100%_100%,0_100%)]";
const FOLD_CORNER = "absolute top-0 right-0 size-[30%] [clip-path:polygon(0_0,100%_100%,0_100%)]";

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
      {kind === "linked" ? (
        <span className="absolute bottom-[14%] left-[14%] size-[22%] rounded-full bg-current opacity-60" />
      ) : null}
    </span>
  );
}
