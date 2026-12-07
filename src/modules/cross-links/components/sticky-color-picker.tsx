"use client";

import { messages } from "@/lib/messages";
import { STICKY_COLORS, type StickyColor } from "../schemas/location";
import { STICKY_COLOR_STYLES } from "@/lib/sticky/palette";

export function StickyColorPicker({
  value,
  onChange,
  disabled = false,
}: {
  value: StickyColor;
  onChange: (next: StickyColor) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-xs font-medium text-ink-muted">
        {messages.crossLinks.dialogColorLabel}
        <span className="ml-1.5 font-normal">{STICKY_COLOR_STYLES[value].label}</span>
      </legend>
      <div className="flex flex-wrap gap-2.5">
        {STICKY_COLORS.map((color) => {
          const style = STICKY_COLOR_STYLES[color];
          const selected = value === color;
          return (
            <button
              key={color}
              type="button"
              disabled={disabled}
              aria-pressed={selected}
              aria-label={style.label}
              title={style.label}
              onClick={() => onChange(color)}
              className={`grid size-8 place-items-center rounded-[3px] border shadow-sm transition focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface focus-visible:outline-none disabled:opacity-60 ${style.paperClass} ${
                selected
                  ? "ring-2 ring-focus ring-offset-2 ring-offset-surface"
                  : "hover:-translate-y-px hover:shadow-md"
              }`}
            >
              {selected ? (
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  className="size-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.25"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M3.5 8.5l3 3 6-7" />
                </svg>
              ) : null}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
