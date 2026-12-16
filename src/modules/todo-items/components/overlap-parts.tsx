"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { todoItems as todoItemsMessages } from "@/lib/messages/todos";

const P = todoItemsMessages.planner;

/** The small "1/3" mark on a block that shares its time; decorative, the block's name says it. */
export function OverlapBadge({ badge }: { badge: string | null }) {
  if (!badge) return null;
  return (
    <span
      aria-hidden
      data-testid="overlap-badge"
      className="float-right ml-1 rounded-sm bg-surface/80 px-0.5 text-[10px] leading-4 font-semibold tabular-nums"
    >
      {badge}
    </span>
  );
}

export interface OverlapListItem {
  key: string;
  label: string;
  href?: string | null;
  onSelect?: () => void;
}

/**
 * The "+N" chip on a group too wide to show whole: opens a list of every item at that time.
 * Escape or a press outside closes it.
 */
export function OverlapMoreChip({
  hidden,
  items,
  style,
}: {
  hidden: number;
  items: readonly OverlapListItem[];
  style?: React.CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  return (
    <div
      ref={rootRef}
      className="absolute right-0.5 z-20"
      style={style}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={P.groupMoreLabel(items.length)}
        data-testid="overlap-more"
        onClick={() => setOpen((current) => !current)}
        className="rounded-full border border-line bg-surface px-1.5 text-[11px] font-semibold text-ink shadow-sm hover:bg-hover"
      >
        {P.groupMore(hidden)}
      </button>
      {open ? (
        <div
          id={listId}
          data-testid="overlap-more-list"
          className="absolute right-0 mt-1 w-60 rounded-md border border-line bg-surface-raised py-1 shadow-lg"
        >
          <p className="px-3 py-1 text-xs font-semibold text-ink-muted">{P.groupHeading}</p>
          <ul>
            {items.map((item) => (
              <li key={item.key}>
                {item.href ? (
                  <Link
                    href={item.href}
                    className="block px-3 py-1.5 text-xs text-ink hover:bg-hover"
                    onClick={() => setOpen(false)}
                  >
                    {item.label}
                  </Link>
                ) : item.onSelect ? (
                  <button
                    type="button"
                    className="block w-full px-3 py-1.5 text-left text-xs text-ink hover:bg-hover"
                    onClick={() => {
                      setOpen(false);
                      item.onSelect?.();
                    }}
                  >
                    {item.label}
                  </button>
                ) : (
                  <span className="block px-3 py-1.5 text-xs text-ink">{item.label}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
