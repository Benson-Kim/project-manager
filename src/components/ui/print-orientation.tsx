"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { messages } from "@/lib/messages";

export const ORIENTATIONS = ["portrait", "landscape"] as const;
export type Orientation = (typeof ORIENTATIONS)[number];

const STORE_KEY = "print-orientation";

export function readOrientation(stored: string | null): Orientation {
  return stored === "landscape" ? "landscape" : "portrait";
}

const keep = () => () => {};

function remembered(page: string): string | null {
  try {
    return window.localStorage.getItem(`${STORE_KEY}:${page}`);
  } catch {
    return null;
  }
}

/**
 * Turns a printed page sideways and back. The choice is written on the page
 * itself (data-orientation), which the print stylesheet reads to pick the paper,
 * so what the preview shows is what comes out of the printer. It is remembered
 * for the next print: a project whose tables are wide stays landscape without
 * being asked again.
 */
export function PrintOrientation({ page, label }: { page: string; label: string }) {
  const [picked, setPicked] = useState<Orientation | null>(null);
  const stored = useSyncExternalStore(
    keep,
    () => remembered(page),
    () => null,
  );
  const orientation = picked ?? readOrientation(stored);

  useEffect(() => {
    const target = document.querySelector(`[data-print-page="${page}"]`);
    target?.setAttribute("data-orientation", orientation);
  }, [page, orientation]);

  const choose = (value: Orientation) => {
    setPicked(value);
    try {
      window.localStorage.setItem(`${STORE_KEY}:${page}`, value);
    } catch {
      // A reader with storage turned off simply chooses again next time.
    }
  };

  return (
    <div
      role="group"
      aria-label={label}
      data-testid="print-orientation"
      className="inline-flex overflow-hidden rounded-md border border-line bg-surface print:hidden"
    >
      {ORIENTATIONS.map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={orientation === value}
          data-testid={`orientation-${value}`}
          onClick={() => choose(value)}
          className={`min-h-11 border-r border-line px-3 text-sm last:border-r-0 transition-colors ${
            orientation === value
              ? "bg-accent font-semibold text-white"
              : "text-ink-muted hover:bg-surface-soft hover:text-ink"
          }`}
        >
          {messages.print.orientations[value]}
        </button>
      ))}
    </div>
  );
}
