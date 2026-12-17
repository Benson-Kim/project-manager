"use client";

import { print as printMessages } from "@/lib/messages/common";

export const ORIENTATIONS = ["portrait", "landscape"] as const;
export type Orientation = (typeof ORIENTATIONS)[number];

export function readOrientation(stored: string | null): Orientation {
  return stored === "landscape" ? "landscape" : "portrait";
}

/**
 * Portrait or landscape for a printed page, as two pressed buttons. The page that shows it owns
 * the choice: it turns the paper its print stylesheet asks for, and decides whether and where the
 * choice is kept.
 */
export function PrintOrientation({
  value,
  onChange,
  label,
  testId = "print-orientation",
}: {
  value: Orientation;
  onChange: (value: Orientation) => void;
  label: string;
  testId?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      data-testid={testId}
      className="inline-flex overflow-hidden rounded-md border border-line bg-surface print:hidden"
    >
      {ORIENTATIONS.map((each) => (
        <button
          key={each}
          type="button"
          aria-pressed={value === each}
          data-testid={`orientation-${each}`}
          onClick={() => {
            if (each !== value) onChange(each);
          }}
          className={`min-h-control border-r border-line px-3 text-sm last:border-r-0 transition-colors ${
            value === each
              ? "bg-accent font-semibold text-white"
              : "text-ink-muted hover:bg-surface-soft hover:text-ink"
          }`}
        >
          {printMessages.orientations[each]}
        </button>
      ))}
    </div>
  );
}
